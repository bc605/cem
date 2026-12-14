import { adminWrite } from './admin-contract.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import { adminIdentity, lockGrantChanges, type AdminIdentity } from './admin-scope.js'
import { may, scoped } from './admin-hr.js'
import { createSetting, editSetting, changeSettingStatus } from './attendance-settings.js'
import { settingSchema, check } from './attendance-rules.js'
import { testPoint } from './attendance-work.js'
import { getCalendar } from './official-holidays.js'
import {
  employeeAccess,
  annualAt,
  accessHistory,
  saveEmployeeAccess,
  saveAnnualRule,
} from './annual-policies.js'
import { dutyAt } from './employee-duty.js'
import { createScheduleDays, decideSchedule } from './schedules.js'
import { idSchema } from './finance-scope.js'
import { ApiError } from './errors.js'

const target = z.object({ companyId: idSchema, departmentId: idSchema.nullable().optional() })
const reason = z.string().trim().min(1).max(500)
const person = z.string().trim().min(1).max(32)
const actionActor = (u: AdminIdentity) => ({ actor: 'admin:' + u.id, role: 'dev-admin' as const })
type Owner = { company_id: number | null; department_id: number | null }
const catalogVisible = (alias: string) =>
  `((${alias}.company_id IS NULL AND NOT EXISTS(SELECT 1 FROM companies c WHERE NOT EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission='attendance.view' AND g.company_id=c.id AND g.department_id IS NULL))) OR EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission='attendance.view' AND g.company_id=${alias}.company_id AND (${alias}.department_id IS NULL OR g.department_id IS NULL OR g.department_id=${alias}.department_id)))`
const matches = (a: Owner, b: Owner) =>
  a.company_id === b.company_id && (a.department_id === null || a.department_id === b.department_id)
const allGrants = (u: AdminIdentity) => [...u.grants, ...u.departmentGrants]
async function employee(
  tx: SqlExecutor,
  u: AdminIdentity,
  id: string,
  permission = 'attendance.view',
  lock = false
) {
  const [row] = await tx.query<Owner>(
    `SELECT company_id,department_id FROM employees e WHERE id=$2 AND ${scoped('e', "'attendance.view'")} ${lock ? 'FOR UPDATE' : ''}`,
    [u.id, id]
  )
  if (!row) throw new ApiError(404, '找不到適用人員')
  if (!may(u, permission, row.company_id!, row.department_id))
    throw new ApiError(403, '缺少此部門的操作權')
  return row
}
async function owned(
  tx: SqlExecutor,
  u: AdminIdentity,
  table: 'attendance_settings' | 'annual_rules',
  id: number,
  permission?: string
) {
  const [row] = await tx.query<Owner>(
    `SELECT company_id,department_id FROM ${table} t WHERE id=$2 AND ${catalogVisible('t')} FOR SHARE`,
    [u.id, id]
  )
  if (!row) throw new ApiError(404, '找不到此設定')
  if (
    permission &&
    (row.company_id === null || !may(u, permission, row.company_id, row.department_id))
  )
    throw new ApiError(403, '缺少此設定的維護權')
  return row
}
async function newOwner(tx: SqlExecutor, u: AdminIdentity, body: unknown) {
  const x = target.parse(body),
    dept = x.departmentId ?? null
  if (
    !may(u, 'attendance.create', x.companyId, dept) ||
    !may(u, 'attendance.view', x.companyId, dept)
  )
    throw new ApiError(403, '缺少此範圍的建檔權')
  check(
    (
      await tx.query(
        "SELECT 1 FROM companies c WHERE c.id=$1 AND c.status='active' AND ($2::int IS NULL OR EXISTS(SELECT 1 FROM departments d WHERE d.id=$2 AND d.company_id=c.id AND d.status='active'))",
        [x.companyId, dept]
      )
    ).length,
    '請選擇有效的公司與部門'
  )
  return { company_id: x.companyId, department_id: dept }
}
export function registerAdminAttendance(
  api: FastifyInstance,
  db: Database,
  who: (r: FastifyRequest) => AdminIdentity,
  profileOnly = false
) {
  const root = '/hr/attendance/'
  function viewer(req: FastifyRequest) {
    const u = who(req)
    if (!allGrants(u).some((g) => g.permission === 'attendance.view'))
      throw new ApiError(403, '缺少出勤查看權')
    return u
  }
  function write<T>(req: FastifyRequest, fn: (tx: SqlExecutor, u: AdminIdentity) => Promise<T>) {
    if (profileOnly) return adminWrite(db, req, fn)
    return db.transaction(async (tx) => {
      await lockGrantChanges(tx)
      return fn(tx, await adminIdentity(tx, viewer(req)))
    })
  }
  const base = profileOnly ? '/hr/employees/:id/attendance' : root + 'employee-access'
  api.get(base, async (req) => {
    const u = viewer(req),
      x = z
        .object({ employeeId: person, date: z.iso.date() })
        .parse(
          profileOnly
            ? {
                employeeId: (req.params as { id: string }).id,
                date: (req.query as { asOf: string }).asOf,
              }
            : req.query
        )
    await employee(db, u, x.employeeId)
    const access = await employeeAccess(db, x.employeeId, x.date)
    const annualId = await annualAt(db, x.employeeId, x.date)
    const duty = await dutyAt(db, x.employeeId, x.date)
    if (!profileOnly) return { ...access, annualId, duty }
    // A pre-scope assignment may be retained without exposing the legacy catalog or its config.
    const bound = [...access.points, ...access.leaves, ...(duty ? [duty.dutyId] : [])]
    const legacyLabels = await db.query(
      `SELECT id, name, version, config->>'kind' AS kind FROM attendance_settings
       WHERE company_id IS NULL AND id=ANY($1::int[])
       UNION ALL SELECT id, name, revision, 'annual' FROM annual_rules
       WHERE company_id IS NULL AND id=$2`,
      [bound, annualId]
    )
    return { ...access, annualId, duty, legacyLabels }
  })
  api.get(base + '/history', async (req) => {
    const u = viewer(req),
      x = z
        .object({ employeeId: person })
        .parse(
          profileOnly
            ? {
                employeeId: (req.params as { id: string }).id,
                date: (req.query as { asOf: string }).asOf,
              }
            : req.query
        )
    await employee(db, u, x.employeeId)
    return accessHistory(db, x.employeeId)
  })
  api.post(profileOnly ? base + '/versions' : base, async (req) => {
    const params = req.body as Record<string, unknown>
    const body = profileOnly
      ? {
          employeeId: (req.params as { id: string }).id,
          date: params.effectiveFrom,
          reason: params.reason,
          points: params.pointVersionIds,
          leaves: params.leaveGroupVersionIds,
          annualId: params.annualRuleVersionId,
          dutyId: params.dutyVersionId,
          dutyEnds: params.dutyEnd,
          remote: params.isRemote,
          remoteUntil: params.remoteTo,
          previousStart: params.previousStart,
          revision: params.version,
          previousDuty: params.previousDuty,
        }
      : req.body
    const x = z
      .object({
        employeeId: person,
        points: z.array(idSchema).max(200),
        leaves: z.array(idSchema).max(200),
        dutyId: idSchema.nullable(),
        annualId: idSchema.nullable(),
        date: z.iso.date(),
        reason,
      })
      .parse(body)
    return write(req, async (tx, u) => {
      const e = await employee(tx, u, x.employeeId, 'attendance.assign', true)
      const prior = await employeeAccess(tx, x.employeeId, x.date),
        priorDuty = await dutyAt(tx, x.employeeId, x.date),
        priorAnnual = await annualAt(tx, x.employeeId, x.date)
      const retained = new Set([...prior.points, ...prior.leaves, priorDuty?.dutyId])
      const checkOne = async (table: 'attendance_settings' | 'annual_rules', id: number) => {
        const existing = table === 'annual_rules' ? id === priorAnnual : retained.has(id)
        if (profileOnly && existing) {
          const [legacy] = await tx.query(
            `SELECT 1 FROM ${table} WHERE id=$1 AND company_id IS NULL FOR SHARE`, [id]
          )
          if (legacy) return
        }
        const o = await owned(tx, u, table, id)
        check(o.company_id === null ? existing : matches(o, e), '設定與員工適用範圍不符')
      }
      for (const id of [...x.points, ...x.leaves, ...(x.dutyId ? [x.dutyId] : [])])
        await checkOne('attendance_settings', id)
      if (x.annualId) await checkOne('annual_rules', x.annualId)
      return saveEmployeeAccess(tx, actionActor(u), body, x.reason)
    })
  })
  if (profileOnly) return
  api.get(root + 'scopes', async (req) => {
    const u = viewer(req)
    const scopes = await db.query(
      `SELECT c.id AS "companyId",c.name AS company,d.id AS "departmentId",d.name AS department FROM companies c LEFT JOIN LATERAL(SELECT dd.id,dd.name FROM departments dd WHERE dd.company_id=c.id AND EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission='attendance.view' AND g.company_id=c.id AND (g.department_id IS NULL OR g.department_id=dd.id)) UNION ALL SELECT NULL,NULL) d ON true WHERE EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission='attendance.view' AND g.company_id=c.id) ORDER BY c.name,d.name NULLS FIRST`,
      [u.id]
    )
    const legacy = await db.query(
      `SELECT 1 FROM (SELECT company_id,department_id FROM attendance_settings WHERE company_id IS NULL UNION SELECT company_id,department_id FROM annual_rules WHERE company_id IS NULL) s WHERE ${catalogVisible('s')} LIMIT 1`,
      [u.id]
    )
    if (legacy.length)
      scopes.push({
        companyId: null,
        company: '舊版未歸屬設定',
        departmentId: null,
        department: null,
      })
    return scopes
  })
  for (const type of ['settings', 'annual-policies'] as const)
    api.get(root + type, async (req) => {
      const u = viewer(req),
        e = z.object({ employeeId: person.optional() }).parse(req.query).employeeId
      const owner = e ? await employee(db, u, e) : null
      const filter = ` WHERE ${catalogVisible('s')} AND ($2::int IS NULL OR s.company_id IS NULL OR (s.company_id=$2 AND (s.department_id IS NULL OR s.department_id=$3)))`
      const args = [u.id, owner?.company_id ?? null, owner?.department_id ?? null]
      if (type === 'annual-policies')
        return {
          rules: await db.query(
            'SELECT s.id,s.name,s.starts::text,s.config,s.revision,s.company_id AS "companyId",s.department_id AS "departmentId" FROM annual_rules s' +
              filter +
              ' ORDER BY starts DESC,id DESC',
            args
          ),
        }
      return db.query(
        `SELECT s.id,s.name,s.code,s.starts::text,s.ends::text,s.config,s.version,s.revision,s.status,s.company_id AS "companyId",s.department_id AS "departmentId",
  (SELECT count(*)::int FROM employees e WHERE ${scoped('e', "'attendance.view'")} AND e.status='active' AND s.status='published' AND p.today BETWEEN s.starts AND coalesce(s.ends,'infinity'::date) AND
    (EXISTS(SELECT 1 FROM attendance_assignments a WHERE a.employee_id=e.id AND a.duty_id=s.id AND p.today BETWEEN a.starts AND coalesce(a.ends,'infinity'::date)) OR s.id=ANY(coalesce((SELECT a.points||a.leaves FROM employee_attendance_access a WHERE a.employee_id=e.id AND a.starts<=p.today ORDER BY a.inherited,a.starts DESC LIMIT 1),'{}'::int[])))) AS "appliedCount"
   FROM attendance_settings s CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Taipei')::date AS today)p` +
          filter +
          ' ORDER BY s.id DESC',
        args
      )
    })
  api.post(root + 'settings', async (req) => {
    const x = settingSchema
      .extend({ id: idSchema.optional(), sourceId: idSchema.optional(), reason })
      .parse(req.body)
    return write(req, async (tx, u) => {
      const owner = x.id
        ? await owned(tx, u, 'attendance_settings', x.id, 'attendance.edit')
        : await newOwner(tx, u, req.body)
      if (x.sourceId) {
        const source = await owned(tx, u, 'attendance_settings', x.sourceId, 'attendance.create')
        check(
          source.company_id === owner.company_id && source.department_id === owner.department_id,
          '新版須沿用原適用範圍'
        )
      }
      if (x.config.kind === 'leaveGroup')
        for (const m of x.config.members)
          if (m.definitionId) {
            const d = await owned(tx, u, 'attendance_settings', m.definitionId)
            check(matches(d, owner), '群組成員不在適用範圍')
          }
      if (x.id) return editSetting(tx, actionActor(u), x.id, req.body, x.reason)
      const row = await createSetting(tx, actionActor(u), req.body, x.reason)
      await tx.query('UPDATE attendance_settings SET company_id=$2,department_id=$3 WHERE id=$1', [
        row!.id,
        owner.company_id,
        owner.department_id,
      ])
      return row
    })
  })
  api.post(root + 'settings/:id/status', async (req) => {
    const id = idSchema.parse((req.params as { id: string }).id),
      x = z.object({ reason }).parse(req.body)
    return write(req, async (tx, u) => {
      await owned(tx, u, 'attendance_settings', id, 'attendance.publish')
      return changeSettingStatus(tx, actionActor(u), id, req.body, x.reason)
    })
  })
  api.post(root + 'test-point', async (req) => {
    const u = viewer(req)
    await owned(db, u, 'attendance_settings', z.object({ id: idSchema }).parse(req.body).id)
    return testPoint(db, req.body)
  })
  api.get(root + 'holidays/:year', async (req) => {
    viewer(req)
    return getCalendar(
      db,
      z.coerce
        .number()
        .int()
        .min(1900)
        .max(2199)
        .parse((req.params as { year: string }).year)
    )
  })
  api.post(root + 'annual-policies', async (req) => {
    const x = z.object({ id: idSchema.optional(), reason }).parse(req.body)
    return write(req, async (tx, u) => {
      const o = x.id
        ? await owned(tx, u, 'annual_rules', x.id, 'attendance.edit')
        : await newOwner(tx, u, req.body)
      return saveAnnualRule(tx, actionActor(u), req.body, x.reason, o.company_id, o.department_id)
    })
  })
  api.get(root + 'candidates', async (req) =>
    db.query(
      `SELECT e.id,e.name,greatest(a.starts,d.starts,e.hire_date)::text AS starts,least(a.ends,d.ends)::text AS ends,d.name AS "dutyName" FROM employees e JOIN attendance_assignments a ON a.employee_id=e.id JOIN attendance_settings d ON d.id=a.duty_id WHERE e.status='active' AND d.status='published' AND d.config->>'mode'='scheduled' AND ${scoped('e', "'attendance.view'")} AND ${scoped('e', "'attendance.create'")} ORDER BY e.id,a.starts`,
      [viewer(req).id]
    )
  )
  api.get(root + 'schedule-days', async (req) => {
    const x = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).parse(req.query)
    return db.query(
      `SELECT s.id,s.employee_id AS "employeeId",e.name AS "employeeName",s.work_date::text AS date,s.duty_id AS "dutyId",d.name AS "dutyName",s.kind,s.status,s.reason,s.opinion,e.company_id AS "companyId",e.department_id AS "departmentId" FROM employee_schedule_days s JOIN employees e ON e.id=s.employee_id JOIN attendance_settings d ON d.id=s.duty_id WHERE ${scoped('e', "'attendance.view'")} AND s.work_date >=$2::date AND s.work_date<$2::date+interval '1 month' ORDER BY s.work_date,e.id,s.id`,
      [viewer(req).id, x.month + '-01']
    )
  })
  api.post(root + 'schedule-days', async (req) => {
    const x = z.object({ employeeId: person, reason }).parse(req.body)
    return write(req, async (tx, u) => {
      await employee(tx, u, x.employeeId, 'attendance.create', true)
      return createScheduleDays(tx, actionActor(u), req.body)
    })
  })
  api.post(root + 'schedule-days/decision', async (req) => {
    const x = z
      .object({
        ids: z.array(idSchema).min(1).max(2000),
        action: z.enum(['publish', 'remove']),
        opinion: reason,
      })
      .parse(req.body)
    return write(req, async (tx, u) => {
      const ids = [...new Set(x.ids)]
      const items = await tx.query(
        `SELECT s.id,s.kind,s.status FROM employee_schedule_days s JOIN employees e ON e.id=s.employee_id WHERE s.id=ANY($3::int[]) AND ${scoped('e', "'attendance.view'")} AND ${scoped('e')} ORDER BY e.id,s.work_date FOR UPDATE OF e,s`,
        [u.id, x.action === 'publish' ? 'schedule.publish' : 'attendance.edit', ids]
      )
      if (items.length !== ids.length) throw new ApiError(403, '所選班表超出操作範圍')
      if (x.action === 'remove')
        check(
          items.every((r) => r.kind === 'work' && r.status === 'draft'),
          '僅可移除上班草稿'
        )
      return decideSchedule(tx, { ...x, ids }, actionActor(u))
    })
  })
}
