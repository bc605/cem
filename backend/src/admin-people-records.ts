import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import { adminIdentity, lockGrantChanges, type AdminIdentity } from './admin-scope.js'
import { scoped, may } from './admin-hr.js'
import { reviewLeave, resolveDuty } from './attendance-work.js'
import { monthlyPunchOverview } from './punch-overview.js'
import { decideSchedule } from './schedules.js'
import { audit } from './audit.js'
import { ApiError } from './errors.js'
import { paging, idSchema } from './finance-scope.js'

const kindSchema = z.enum(['clock', 'leave-records', 'worklogs', 'changes', 'schedule-review'])
const why = z.string().trim().min(1).max(500)
const card = "CASE WHEN action='in' THEN '上班卡' ELSE '下班卡' END"
const eventReason = (kind: string, id: string) =>
  `coalesce((SELECT reason FROM audit_events WHERE entity_type='${kind}' AND entity_id=${id}::text AND action IN ('approved','rejected','withdrawn','approve','reject','return') ORDER BY id DESC LIMIT 1),'')`
const displayTime = (field: string) =>
  `to_char(${field} AT TIME ZONE 'Asia/Taipei','YYYY-MM-DD HH24:MI')`
const employmentType = `CASE WHEN before_summary->>'status' IS DISTINCT FROM after_summary->>'status' AND after_summary->>'status'='departed' THEN '離職'
 WHEN before_summary->>'status' IS DISTINCT FROM after_summary->>'status' AND after_summary->>'status'='on_leave' THEN '留停'
 WHEN before_summary->>'status'='on_leave' AND after_summary->>'status'='active' THEN '復職'
 WHEN before_summary->>'employmentStage' IS DISTINCT FROM after_summary->>'employmentStage' AND after_summary->>'employmentStage'='regular' THEN '轉正'
 WHEN before_summary->'positionId' IS DISTINCT FROM after_summary->'positionId' OR before_summary->'departmentId' IS DISTINCT FROM after_summary->'departmentId' OR before_summary->'teamId' IS DISTINCT FROM after_summary->'teamId' THEN '轉調' ELSE '任職資料異動' END`
const orgChange = (side: 'before_summary' | 'after_summary') =>
  `(SELECT concat_ws('／',c.name,${side}->>'employeeNo',d.name,t.name,${side}->>'title') FROM departments d JOIN companies c ON c.id=d.company_id LEFT JOIN teams t ON t.department_id=d.id AND t.id=(${side}->>'teamId')::int WHERE d.id=(${side}->>'departmentId')::int AND EXISTS (SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission='people.view' AND g.company_id=d.company_id AND (g.department_id IS NULL OR g.department_id=d.id)))`
const moveDetails = `'原任職',${orgChange('before_summary')},'異動後任職',${orgChange('after_summary')}`
const queries = {
  clock: `SELECT 'p'||p.id AS id,p.employee_id,p.work_date,p.method AS status,${card} AS subject,coalesce(s.name,'') AS reason,
 jsonb_build_object('打卡時間',${displayTime('occurred_at')},'打卡來源',p.method,'補卡申請編號',p.correction_id) AS detail
 FROM attendance_punches p LEFT JOIN attendance_settings s ON s.id=p.point_id
 UNION ALL SELECT 'r'||r.id,r.employee_id,r.work_date,r.status,'補卡申請 · '||${card},r.reason,
 jsonb_build_object('申請補卡時間',${displayTime('requested_at')},'審核理由',${eventReason('punch_request', 'r.id')}) FROM employee_punch_requests r`,
  'leave-records': `SELECT a.id::text,a.employee_id,a.work_date,a.status,coalesce(a.member_name,s.name) AS subject,a.reason,
 jsonb_build_object('開始時間',lpad((a.start_min/60)::text,2,'0')||':'||lpad((a.start_min%60)::text,2,'0'),'結束時間',lpad((a.end_min/60)::text,2,'0')||':'||lpad((a.end_min%60)::text,2,'0'),'時數',round(a.minutes/60.0,2),'審核理由',${eventReason('attendance_leave', 'a.id')}) AS detail
 FROM attendance_leave_entries a JOIN attendance_settings s ON s.id=a.leave_id`,
  worklogs: `SELECT w.id::text,w.employee_id,w.work_date,w.status,'工作日誌' AS subject,w.proxy_reason AS reason,
 jsonb_build_object('已完成工作',completed,'遇到的問題',issues,'下一步',next_step,'提交人',actor,'提交時間',${displayTime('submitted_at')},'退回理由',nullif(review_reason,''),'上次退回意見',CASE WHEN status='submitted' THEN ${eventReason('work_log', 'w.id')} END) AS detail FROM attendance_work_logs w`,
  changes: `SELECT 'h'||id AS id,entity_id AS employee_id,coalesce(effective_date,(occurred_at AT TIME ZONE 'Asia/Taipei')::date) AS work_date,'effective' AS status,
 CASE WHEN action='create' THEN '到職' ELSE ${employmentType} END AS subject,reason,jsonb_build_object(${moveDetails},'操作人',actor,'登記時間',${displayTime('occurred_at')}) AS detail
 FROM audit_events WHERE entity_type='employee' AND (action='create' OR before_summary IS DISTINCT FROM after_summary)
 UNION ALL SELECT 'f'||id,employee_id,effective_date,CASE WHEN error='' THEN 'scheduled' ELSE 'failed' END,${employmentType},reason,jsonb_build_object(${moveDetails},'操作人',actor,'登記時間',${displayTime('created_at')},'處理錯誤',error) FROM pending_employment_changes`,
  'schedule-review': `SELECT s.id::text,s.employee_id,s.work_date,s.status,d.name AS subject,s.reason,jsonb_build_object('申請類型','排休','審核意見',s.opinion) AS detail FROM employee_schedule_days s JOIN attendance_settings d ON d.id=s.duty_id WHERE s.kind='rest'`,
}
const personCols =
  'e.id AS "employeeId",e.employee_no AS "employeeNo",e.name AS "employeeName",e.company_id AS "companyId",e.department_id AS "departmentId",d.name AS department,t.name AS team'
const org = ' JOIN departments d ON d.id=e.department_id LEFT JOIN teams t ON t.id=e.team_id '
const actionTable = {
  clock: 'employee_punch_requests',
  'leave-records': 'attendance_leave_entries',
  worklogs: 'attendance_work_logs',
  'schedule-review': 'employee_schedule_days',
} as const
async function approveCorrection(tx: SqlExecutor, id: number, employee: string, mayExceedLimit: boolean) {
  const [r] = await tx.query<{ date: string; action: 'in' | 'out'; at: Date }>(
    "SELECT work_date::text AS date,action,requested_at AS at FROM employee_punch_requests WHERE id=$1 AND status='pending' FOR UPDATE",
    [id]
  )
  if (!r) throw new ApiError(409, '此申請已處理')
  const duty = await resolveDuty(tx, employee, r.date)
  if (
    duty.day !== 'work' ||
    !duty.config.options?.correction?.enabled ||
    !duty.config.options.correction.types.includes(r.action)
  )
    throw new ApiError(422, '當日制度不適用此補卡')
  // The decision transaction already locks the employee row, serializing decisions on different requests.
  const [approved] = await tx.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM employee_punch_requests WHERE employee_id=$1 AND status='approved' AND work_date>=date_trunc('month',$2::date) AND work_date<date_trunc('month',$2::date)+interval '1 month'",
    [employee, r.date]
  )
  const exceeded = approved!.count >= duty.config.options.correction.monthlyLimit
  if (exceeded && !mayExceedLimit) throw new ApiError(409, '已達當月補卡核准上限，需另有超限核准權')
  const prior = await tx.query<{ action: string; at: Date }>(
    'SELECT action,occurred_at AS at FROM attendance_punches WHERE employee_id=$1 AND work_date=$2',
    [employee, r.date]
  )
  if (
    prior.some(
      (p) =>
        p.action === r.action ||
        (r.action === 'in'
          ? +new Date(r.at) >= +new Date(p.at)
          : +new Date(r.at) <= +new Date(p.at))
    )
  )
    throw new ApiError(409, '已有相同卡別，或上下班時間順序不符')
  await tx.query(
    "INSERT INTO attendance_punches(employee_id,work_date,action,duty_id,method,occurred_at,correction_id) VALUES($1,$2,$3,$4,'correction',$5,$6)",
    [employee, r.date, r.action, duty.id, r.at, id]
  )
  return exceeded
}
export function registerPeopleRecords(
  api: FastifyInstance,
  db: Database,
  who: (req: FastifyRequest) => AdminIdentity,
  changesOnly = false
) {
  api.get(changesOnly ? '/hr/employment-changes' : '/hr/records/:kind', async (req) => {
    const kind = changesOnly ? 'changes' : kindSchema.parse((req.params as { kind: string }).kind),
      u = who(req),
      key = kind === 'changes' ? 'people.view' : 'attendance.view'
    const q = paging
      .extend({
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        view: z.enum(['detail', 'month']).default('detail'),
        employeeId: z.string().min(1).max(120).optional(),
        search: z.string().trim().max(120).default(''),
        status: z.string().max(40).default(''),
        companyId: idSchema.optional(),
        departmentId: idSchema.optional(),
      })
      .parse(req.query)
    if (![...u.grants, ...u.departmentGrants].some((g) => g.permission === key))
      throw new ApiError(403, '缺少查看權')
    const peopleFilter = `${scoped('e')} AND concat_ws(' ',e.employee_no,e.name,e.nickname,d.name,t.name) ILIKE '%'||$3||'%'
      AND ($6::text IS NULL OR e.id=$6) AND ($4::int IS NULL OR e.company_id=$4) AND ($5::int IS NULL OR e.department_id=$5)`
    const where = ` FROM (${queries[kind]}) r JOIN LATERAL employee_scope_at(r.employee_id,CASE WHEN r.status IN ('pending','scheduled','failed') THEN NULL ELSE r.work_date END) e ON true ${org} WHERE ${peopleFilter} AND r.work_date>= $7::date AND r.work_date<$7::date+interval '1 month' AND ($8='' OR r.status=$8 ${kind === 'changes' ? 'OR r.subject=$8' : ''})`
    const personArgs = [
      u.id,
      key,
      q.search,
      q.companyId ?? null,
      q.departmentId ?? null,
      q.employeeId ?? null,
    ]
    const args = [...personArgs, q.month + '-01', q.status],
      offset = (q.page - 1) * q.pageSize
    if (q.view === 'month') {
      if (kind !== 'clock' && kind !== 'leave-records')
        throw new ApiError(422, '這項紀錄不支援月表')
      // A page is a set of employees. Never paginate punches or leaves before aggregating.
      const roster = ` FROM employees e ${org} WHERE ${peopleFilter}
        AND e.hire_date < $7::date + interval '1 month'`
      const rosterArgs = [...personArgs, q.month + '-01']
      const [count] = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n' + roster,
        rosterArgs
      )
      const staff = await db.query<{ employeeId: string }>(
        `SELECT ${personCols},e.nickname` + roster + ' ORDER BY e.id LIMIT $8 OFFSET $9',
        [...rosterArgs, q.pageSize, offset]
      )
      if (!staff.length) return { items: [], total: count!.n }
      const ids = staff.map((p) => p.employeeId)
      const overview = await monthlyPunchOverview(db, q.month, ids, u.id)
      const bounds = [ids, q.month + '-01']
      const leaves = await db.query<{ employeeId: string }>(
        `SELECT l.employee_id AS "employeeId",l.work_date::text AS date,l.status,
          coalesce(l.member_name,s.name) AS name,coalesce(l.member_rule,s.config)->>'category' AS category,
          l.start_min AS "startMin",l.end_min AS "endMin",l.minutes
         FROM attendance_leave_entries l JOIN attendance_settings s ON s.id=l.leave_id
         JOIN LATERAL employee_scope_at(l.employee_id,CASE WHEN l.status='pending' THEN NULL ELSE l.work_date END) o ON true
         WHERE ${scoped('o', "'attendance.view'").replace('$1', '$4')} AND l.employee_id=ANY($1::text[]) AND l.work_date >= $2::date AND l.work_date < $2::date + interval '1 month'
           AND ($3='' OR l.status=$3) ORDER BY l.work_date,l.start_min,l.id`,
        [...bounds, kind === 'leave-records' ? q.status : '', u.id]
      )
      const punches =
        kind === 'clock'
          ? await db.query<{ employeeId: string }>(
              `SELECT p.employee_id AS "employeeId",p.work_date::text AS date,p.action,
           ${displayTime('p.occurred_at')} AS at,p.method,s.name AS point,
           (SELECT ev.reason FROM audit_events ev WHERE ev.entity_type='attendance_punch'
             AND ev.entity_id=p.id::text AND ev.action='manual' ORDER BY ev.id DESC LIMIT 1) AS note
         FROM attendance_punches p LEFT JOIN attendance_settings s ON s.id=p.point_id
         JOIN LATERAL employee_scope_at(p.employee_id,p.work_date) o ON true
         WHERE ${scoped('o', "'attendance.view'").replace('$1', '$3')} AND p.employee_id=ANY($1::text[]) AND p.work_date >= $2::date AND p.work_date < $2::date + interval '1 month'
         ORDER BY p.occurred_at`,
              [...bounds, u.id]
            )
          : []
      const items = staff.map((person) => {
        const data = overview.get(person.employeeId)
        return {
          ...person,
          holidays: data?.holidays ?? {},
          calendarUnavailable: data?.calendarUnavailable ?? false,
          lateMinutes: kind === 'clock' ? (data?.lateMinutes ?? 0) : 0,
          punchDays: kind === 'clock' ? (data?.punchDays ?? {}) : {},
          punches: punches.filter((p) => p.employeeId === person.employeeId),
          leaves: leaves.filter((l) => l.employeeId === person.employeeId),
        }
      })
      return { items, total: count!.n }
    }
    const select = `SELECT r.id,r.work_date::text AS date,r.status,r.subject,r.reason,r.detail,${personCols}`
    if (kind !== 'clock') {
      const [count] = await db.query<{ n: number }>('SELECT count(*)::int AS n' + where, args)
      const items = await db.query(
        select + where + ' ORDER BY r.work_date DESC,e.id,r.id LIMIT $9 OFFSET $10',
        [...args, q.pageSize, offset]
      )
      return { items, total: count!.n }
    }
    const people = await db.query<{ employeeId: string }>(
      `SELECT ${personCols} FROM employees e ${org} WHERE ${peopleFilter}`,
      personArgs
    )
    const overview = await monthlyPunchOverview(
      db,
      q.month,
      people.map((p) => p.employeeId),
      u.id
    )
    const items = await db.query<{
      employeeId: string
      id: string
      date: string
      status: string
      detail: Record<string, unknown>
    }>(select + where, args)
    const recorded = new Set<string>()
    for (const item of items) {
      if (item.id.startsWith('p')) recorded.add(item.employeeId + '/' + item.date)
      item.detail['出勤異常'] =
        overview.get(item.employeeId)?.punchDays[item.date]?.join('、') || ''
    }
    if (!q.status)
      for (const person of people)
        for (const [date, issues] of Object.entries(
          overview.get(person.employeeId)?.punchDays ?? {}
        )) {
          if (issues.length && !recorded.has(person.employeeId + '/' + date))
            items.push({
              ...person,
              id: 'day/' + date,
              date,
              status: 'missing',
              subject: '缺卡',
              reason: issues.join('、'),
              detail: { 出勤異常: issues.join('、') },
            } as (typeof items)[number])
        }
    items.sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        a.employeeId.localeCompare(b.employeeId) ||
        a.id.localeCompare(b.id)
    )
    return { items: items.slice(offset, offset + q.pageSize), total: items.length }
  })
  if (changesOnly) return
  api.post('/hr/records/:kind/:id/decision', async (req) => {
    const kind = z
      .enum(['clock', 'leave-records', 'worklogs', 'schedule-review'])
      .parse((req.params as { kind: string }).kind)
    const id = idSchema.parse((req.params as { id: string }).id)
    const { action, reason } = z
      .strictObject({
        action: z.enum(['approve', 'reject', 'withdraw', 'return', 'publish']),
        reason: why,
      })
      .parse(req.body)
    return db.transaction(async (tx) => {
      await lockGrantChanges(tx)
      const u = await adminIdentity(tx, who(req)),
        actor = { actor: 'admin:' + u.id, role: 'dev-admin' as const }
      const [row] = await tx.query<{
        employee: string
        company: number
        department: number
        status: string
      }>(
        `SELECT e.id AS employee,e.company_id AS company,e.department_id AS department,r.status FROM ${actionTable[kind]} r JOIN employees e ON e.id=r.employee_id WHERE r.id=$3 AND ${scoped('e')} AND (r.status='pending' OR EXISTS(SELECT 1 FROM employee_scope_at(r.employee_id,r.work_date) o WHERE o.department_id=e.department_id)) ${kind === 'schedule-review' ? "AND r.kind='rest'" : ''} FOR UPDATE OF e,r`,
        [u.id, 'attendance.view', id]
      )
      if (!row) throw new ApiError(404, '找不到紀錄')
      if (
        !may(
          u,
          action === 'publish'
            ? 'schedule.publish'
            : {
                worklogs: 'worklog.return',
                'leave-records': action === 'withdraw' ? 'leave.revoke' : 'leave.review',
                clock: 'correction.review',
                'schedule-review': 'schedule.review',
              }[kind],
          row.company,
          row.department
        )
      )
        throw new ApiError(403, '沒有此部門的操作權限')
      if (
        kind === 'leave-records' &&
        (action === 'approve' || action === 'reject' || action === 'withdraw')
      )
        await reviewLeave(
          tx,
          id,
          action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'withdrawn',
          reason,
          actor,
          () => true
        )
      else if (
        kind === 'schedule-review' &&
        (action === 'approve' || action === 'reject' || action === 'publish')
      )
        await decideSchedule(tx, { ids: [id], action, opinion: reason }, actor)
      else if (kind === 'worklogs' && action === 'return') {
        if (row.status !== 'submitted') throw new ApiError(409, '日誌已退回')
        await tx.query(
          "UPDATE attendance_work_logs SET status='returned',review_reason=$2 WHERE id=$1",
          [id, reason]
        )
        await audit(
          tx,
          actor,
          'return',
          'work_log',
          String(id),
          { status: row.status },
          { status: 'returned' },
          reason
        )
      } else if (kind === 'clock' && (action === 'approve' || action === 'reject')) {
        if (row.status !== 'pending') throw new ApiError(409, '此申請已處理')
        if ((await tx.query('SELECT 1 FROM admin_accounts WHERE id=$1 AND employee_id=$2',[u.id,row.employee])).length)
          throw new ApiError(403,'不可審核自己的補卡')
        const exceeded = action === 'approve' && await approveCorrection(
          tx, id, row.employee, may(u,'correction.exception',row.company,row.department)
        )
        const status = action === 'approve' ? 'approved' : 'rejected'
        await tx.query('UPDATE employee_punch_requests SET status=$2 WHERE id=$1', [id, status])
        await audit(
          tx,
          actor,
          action,
          'punch_request',
          String(id),
          { status: row.status },
          { status, ...(exceeded ? { quotaException: true } : {}) },
          reason
        )
      } else throw new ApiError(422, '操作不適用於此紀錄')
      return { ok: true }
    })
  })
  const attachmentKind = z.enum(['worklogs', 'leave-records'])
  api.get('/hr/record-attachments/:kind/:id', async (req) => {
    const { kind, id } = z.object({ kind: attachmentKind, id: idSchema }).parse(req.params)
    const source = kind === 'worklogs' ? 'attendance_work_logs' : 'attendance_leave_entries'
    const [row] = await db.query(
      `SELECT r.id ${kind === 'worklogs' ? ',r.attachments AS links' : ',r.proof_id'} FROM ${source} r JOIN LATERAL employee_scope_at(r.employee_id,CASE WHEN r.status='pending' THEN NULL ELSE r.work_date END) e ON true WHERE r.id=$2 AND ${scoped('e', "'attendance.view'")} AND ${scoped('e', "'attachments.read'")}`,
      [who(req).id, id]
    )
    if (!row) throw new ApiError(404, '找不到附件')
    const files =
      kind === 'worklogs'
        ? await db.query(
            'SELECT f.id,f.name FROM work_log_files f JOIN attendance_work_logs w USING(employee_id,work_date) WHERE w.id=$1 ORDER BY f.id',
            [id]
          )
        : await db.query('SELECT id,filename AS name FROM leave_proofs WHERE id=$1', [row.proof_id])
    return { links: row.links ?? [], files }
  })
  api.get('/hr/record-files/:kind/:id', async (req) => {
    const { kind, id } = z.object({ kind: attachmentKind, id: idSchema }).parse(req.params)
    const from =
      kind === 'worklogs'
        ? 'f.name FROM work_log_files f JOIN LATERAL employee_scope_at(f.employee_id,f.work_date) e ON true'
        : `f.filename AS name FROM leave_proofs f JOIN attendance_leave_entries a ON a.proof_id=f.id JOIN LATERAL employee_scope_at(a.employee_id,CASE WHEN a.status='pending' THEN NULL ELSE a.work_date END) e ON true`
    const [file] = await db.query(
      `SELECT translate(encode(f.content,'base64'),chr(10),'') AS data,${from} WHERE f.id=$2 AND ${scoped('e', "'attendance.view'")} AND ${scoped('e', "'attachments.read'")}`,
      [who(req).id, id]
    )
    if (!file) throw new ApiError(404, '找不到附件')
    return file
  })
}
