import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomBytes } from 'node:crypto'
import { passwordHash } from './employee-session.js'
import { z } from 'zod'
import type { Database } from './db.js'
import { ApiError } from './errors.js'
import { adminWrite } from './admin-contract.js'
import type { AdminIdentity } from './admin-scope.js'
import { idSchema, paging } from './finance-scope.js'
import { officeAccess, rights } from './system-content.js'
import { taipeiDate } from './probation.js'

const targetId = (req: FastifyRequest) => z.object({ id: idSchema }).parse(req.params).id
const permitted = (user: AdminIdentity, company: number, key: string) =>
  user.grants.some((g) => g.companyId === company && g.permission === key)
const reason = z.string().trim().min(1).max(500)
const auditSource = `(SELECT md5(row_to_json(o)::text) AS id,o.*,null::text AS reason,'業務' AS source,'已記錄' AS result,null::jsonb AS previous,null::jsonb AS current_state FROM office_activity o
 UNION ALL SELECT 'a-'||a.id||'-'||c.company_id,c.company_id,null,a.actor,a.entity_type,a.action,a.entity_id,
 CASE a.entity_type WHEN 'admin_session' THEN '管理員登入' WHEN 'admin_account' THEN '管理員帳號異動' WHEN 'permission_group' THEN '角色異動' ELSE '權限指派異動' END,
 a.occurred_at,a.reason,'管理員',CASE WHEN a.action='login_failed' THEN '失敗' ELSE '成功' END,a.before_summary,a.after_summary FROM audit_events a JOIN admin_audit_companies c ON c.event_id=a.id) x`
export function registerAdminExtras(
  api: FastifyInstance,
  db: Database,
  identity: (req: FastifyRequest) => AdminIdentity
) {
  api.get('/workspace', async (req) => {
    const u = identity(req)
    const cards: { label: string; value: number; path: string }[] = []
    const visible = [...u.grants, ...u.departmentGrants]
    for (const [key, label, path, table, filter] of [
      [
        'people.view',
        '在職人員',
        '/hr/people/employees',
        'employees',
        "status='active' AND hire_date<=(now() AT TIME ZONE 'Asia/Taipei')::date"
      ],

      ['system.users.view', '啟用管理員', '/administration/users', 'admin_accounts', 'enabled'],
      [
        'system.groups.view',
        '啟用角色',
        '/administration/permission-groups',
        'permission_groups',
        'enabled'
      ]
    ] as const) {
      const system = key.startsWith('system.')
      if (!(system ? u.grants : visible).some((g) => g.permission === key)) continue
      const column = table === 'permission_groups' ? 'created_for_company_id' : 'company_id'
      const [row] = await db.query<{ value: number }>(
        `SELECT count(*)::int AS value FROM ${table} x WHERE ${filter}
        AND EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission=$2 AND g.company_id=x.${column}
        AND ${system ? 'g.department_id IS NULL' : '(g.department_id IS NULL OR g.department_id=x.department_id)'})`,
        [u.id, key]
      )
      cards.push({ label, path, value: row!.value })
    }
    const month=taipeiDate().slice(0,7)
    if(visible.some(g=>g.permission==='attendance.view')){
      const [pending]=await db.query<{value:number}>(
        "SELECT count(*)::int AS value FROM employee_punch_requests r JOIN LATERAL employee_scope_at(r.employee_id,NULL) e ON true WHERE r.status='pending' AND r.work_date>=($2||'-01')::date AND r.work_date<($2||'-01')::date+interval '1 month' AND EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission='attendance.view' AND g.company_id=e.company_id AND (g.department_id IS NULL OR g.department_id=e.department_id))",
        [u.id,month]
      )
      cards.unshift({label:'本月待審補卡', value:pending!.value,path:'/hr/people/clock?month='+month+'&status=pending'})
    }
    return { cards }
  })
  api.get('/finance/register/:kind', async (req) => {
    const u = identity(req)
    const { kind } = z.object({ kind: z.enum(['subjects', 'cash-records']) }).parse(req.params)
    const subject = kind === 'subjects'
    const keys = subject ? ['books.view', 'subjects.view'] : ['reports.view', 'cash.view']
    const scopes = (subject ? u.grants : [...u.grants, ...u.departmentGrants]).filter((g) =>
      keys.includes(g.permission)
    )
    if (!scopes.length) throw new ApiError(403, '沒有查詢權限')
    const { page, pageSize, keyword } = paging
      .extend({ keyword: z.string().max(100).default('') })
      .parse(req.query)
    const query = subject
      ? `SELECT c.name AS company,s.name AS title,s.code,s.family AS category,s.active
      FROM finance_subjects s JOIN companies c ON s.company_id IS NULL OR s.company_id=c.id
      WHERE c.id=ANY($1::int[]) AND concat_ws(' ',s.name,s.code,c.name) ILIKE '%'||$2||'%'`
      : `SELECT c.name AS company,d.name AS title,l.voucher_id::text AS code,l.business_date::text AS date,
       CASE WHEN l.debit='bank' THEN '收入' ELSE '支出' END AS category,l.amount::text AS amount,l.currency,l.item
       FROM finance_ledger_lines l JOIN departments d ON d.id=l.department_id JOIN companies c ON c.id=l.company_id
       WHERE 'bank' IN (l.debit,l.credit) AND 'clearing' NOT IN (l.credit,l.debit)
       AND EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission IN ('reports.view','cash.view')
       AND g.company_id=l.company_id AND (g.department_id IS NULL OR g.department_id=l.department_id))
       AND concat_ws(' ',c.name,d.name,l.voucher_id) ILIKE '%'||$2||'%'`
    const params = [subject ? scopes.map((g) => g.companyId) : u.id, keyword]
    const [count] = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM (' + query + ') v',
      params
    )
    const items = await db.query(
      query +
        (subject ? ' ORDER BY company,code' : ' ORDER BY date DESC,code,item') +
        ' LIMIT $3 OFFSET $4',
      [...params, pageSize, (page - 1) * pageSize]
    )
    return { items, total: count!.n, page, pageSize }
  })
  api.get('/options/employees', async () => {
    throw new ApiError(404, '後台帳號不提供員工連結')
  })
  api.post('/users/:id/preview', async (req) => {
    const id = targetId(req),
      u = identity(req)
    const [row] = await db.query<{ company_id: number; version: number; enabled: boolean }>(
      'SELECT company_id,version,enabled FROM admin_accounts WHERE id=$1',
      [id]
    )
    if (!row || !permitted(u, row.company_id, 'system.users.view'))
      throw new ApiError(404, '找不到帳號')
    const data = z
      .strictObject({ enabled: z.boolean().optional(), version: idSchema.optional() })
      .parse(req.body)
    if (data.version && row.version !== data.version) throw new ApiError(409, '請重新整理帳號')
    const actions = await db.query(
      `SELECT DISTINCT a.company_id AS "companyId",a.company_wide AS "companyWide",d.department_id AS "departmentId",
      d.include_descendants AS "includeDescendants",p.permission FROM admin_group_assignments a JOIN permission_groups g ON g.id=a.group_id
      JOIN group_permissions p ON p.group_id=g.id LEFT JOIN admin_assignment_departments d ON d.assignment_id=a.id
      WHERE a.account_id=$1 AND a.enabled AND g.enabled AND a.company_id=ANY($2::int[])`,
      [id, u.grants.filter((g) => g.permission === 'system.users.view').map((g) => g.companyId)]
    )
    return {
      before: row.enabled ? actions : [],
      after: (data.enabled ?? row.enabled) ? actions : [],
      version: row.version
    }
  })
  api.patch('/users/:id', async (req) => {
    const id = targetId(req)
    const input = z
      .strictObject({
        displayName: z.string().trim().min(1).max(120).optional(),
        employeeId: z.string().trim().min(1).max(32).nullable().optional(),
        version: idSchema,
        reason
      })
      .refine((x) => x.displayName !== undefined || x.employeeId !== undefined)
      .parse(req.body)
    if (input.employeeId) throw new ApiError(422, '後台帳號不可連結員工')
    return adminWrite(db, req, async (tx, u) => {
      const [target] = await tx.query<{
        company_id: number
        version: number
        standing: boolean
        employee_id: string | null
        display_name: string
      }>(
        'SELECT company_id,version,standing,employee_id,display_name FROM admin_accounts WHERE id=$1 FOR UPDATE',
        [id]
      )
      if (!target || !permitted(u, target.company_id, 'system.users.view'))
        throw new ApiError(404, '找不到帳號')
      if (!permitted(u, target.company_id, 'system.users.edit') || u.id === id)
        throw new ApiError(403, '無法修改此帳號')
      const data = {
        ...input,
        displayName: input.displayName ?? target.display_name,
        employeeId: input.employeeId === undefined ? target.employee_id : input.employeeId
      }
      if (target.version !== data.version) throw new ApiError(409, '請重新整理帳號')
      const detach = data.employeeId !== target.employee_id
      if (detach) {
        const [operator] = await tx.query<{ independent: boolean }>(
          'SELECT (employee_id IS NULL) AS independent FROM admin_accounts WHERE id=$1 AND enabled',
          [u.id]
        )
        const scopes = await tx.query<{ company_id: number; permission: string | null }>(
          'SELECT a.company_id,p.permission FROM admin_group_assignments a LEFT JOIN group_permissions p ON p.group_id=a.group_id WHERE a.account_id=$1 AND a.enabled',
          [id]
        )
        const maintenance = ['system.users.assign', 'system.users.status', 'system.users.reset']
        if (
          target.standing || !operator?.independent ||
          !maintenance.every(key => permitted(u,target.company_id,key)) ||
          scopes.some(g => !maintenance.every(key => permitted(u,g.company_id,key)) ||
            (g.permission !== null && !permitted(u,g.company_id,g.permission)))
        ) throw new ApiError(403, '請由具完整授權範圍的獨立管理員解除舊連結')
        await tx.query(
          `UPDATE admin_accounts SET display_name=$1,employee_id=NULL,enabled=false,requires_reassignment=true,
            independent_reset_required=true,password_hash=$2,failures=0,locked_until=NULL,version=version+1 WHERE id=$3`,
          [data.displayName,await passwordHash(randomBytes(32).toString('hex')),id]
        )
        await tx.query('UPDATE admin_group_assignments SET enabled=false,version=version+1 WHERE account_id=$1 AND enabled',[id])
        await tx.query('DELETE FROM admin_sessions WHERE account_id=$1',[id])
        await tx.query("UPDATE outbox_events SET delivered_at=now() WHERE kind='admin.transfer' AND record_id=$1 AND delivered_at IS NULL",[String(id)])
      } else {
        await tx.query('UPDATE admin_accounts SET display_name=$1,version=version+1 WHERE id=$2',[data.displayName,id])
      }
      await tx.query(
        "INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,before_summary,after_summary) VALUES($1,$2,'admin_account',$3,$4,$5,$6)",
        [
          'admin:' + u.id,
          detach ? 'detach_legacy_employee' : 'edit',
          String(id),
          data.reason,
          JSON.stringify({displayName:target.display_name,legacyLinked:target.employee_id !== null}),
          JSON.stringify({displayName:data.displayName,legacyLinked:data.employeeId !== null,...(detach ? {enabled:false,resetRequired:true} : {})})
        ]
      )
      return { id, version: data.version + 1 }
    })
  })
  api.post('/users/:id/standing', async (req) => {
    const id = targetId(req),
      data = z.strictObject({ version: idSchema, reason }).parse(req.body)
    return adminWrite(db, req, async (tx, u) => {
      const [a] = await tx.query<{ company_id: number; version: number; eligible: boolean }>(
        'SELECT company_id,version,(enabled AND employee_id IS NULL AND NOT standing) AS eligible FROM admin_accounts WHERE id=$1 FOR UPDATE',
        [id]
      )
      if (!a || !permitted(u, a.company_id, 'system.users.view'))
        throw new ApiError(404, '找不到帳號')
      if (
        !permitted(u, a.company_id, 'system.users.assign') ||
        !permitted(u, a.company_id, 'system.groups.edit')
      )
        throw new ApiError(403, '缺少交接權限')
      if (!a.eligible || a.version !== data.version)
        throw new ApiError(409, '請選擇啟用且未連結員工的帳號')
      const [old] = await tx.query<{ id: number }>(
        'SELECT id FROM admin_accounts WHERE company_id=$1 AND standing FOR UPDATE',
        [a.company_id]
      )
      if (old && old.id !== u.id) throw new ApiError(403, '請由原常備管理者交接')
      if (old)
        await tx.query('UPDATE admin_accounts SET standing=false,version=version+1 WHERE id=$1', [
          old.id
        ])
      await tx.query('UPDATE admin_accounts SET standing=true,version=version+1 WHERE id=$1', [id])
      await tx.query(
        "INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,before_summary) VALUES($1,'standing','admin_account',$2,$3,$4)",
        ['admin:' + u.id, String(id), data.reason, JSON.stringify(old ?? {})]
      )
      return { id }
    })
  })
  async function audit(req: FastifyRequest, exporting = false, detail = false) {
    const u = identity(req)
    const q = paging
      .extend({
        actor: z.string().optional(),
        action: z.string().optional(),
        module: z.string().optional(),
        companyId: idSchema.optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
        departmentId: idSchema.optional(),
        recordId: z.string().optional()
      })
      .parse(exporting ? req.body : req.query)
    const view = await rights(db, u, 'activity.view'),
      download = exporting ? await rights(db, u, 'activity.export') : view
    const args = [
      JSON.stringify(view),
      JSON.stringify(download),
      q.companyId ?? null,
      q.module ?? null,
      q.actor ?? null,
      q.action ?? null,
      q.from ?? null,
      q.to ?? null,
      q.departmentId ?? null,
      q.recordId ?? null,
      detail ? z.object({ id: z.string() }).parse(req.params).id : null
    ]
    const where =
      ' FROM ' +
      auditSource +
      ' WHERE ' +
      officeAccess +
      ' AND ' +
      officeAccess.replace('$1', '$2') +
      ` AND ($3::int IS NULL OR x.company_id=$3)
     AND ($4::text IS NULL OR x.module=$4) AND ($5::text IS NULL OR x.actor=$5) AND ($6::text IS NULL OR x.action=$6)
     AND ($7::date IS NULL OR (x.at AT TIME ZONE 'Asia/Taipei')::date>=$7) AND ($8::date IS NULL OR (x.at AT TIME ZONE 'Asia/Taipei')::date<=$8)
     AND ($9::int IS NULL OR x.department_id=$9) AND ($10::text IS NULL OR x.record_id=$10) AND ($11::text IS NULL OR x.id=$11)`
    const [{ total } = { total: 0 }] = await db.query<{ total: number }>(
      'SELECT count(*)::int total' + where,
      args
    )
    const items = await db.query(
      'SELECT x.id,x.company_id AS "companyId",x.department_id AS "departmentId",x.actor,x.module,x.action,x.record_id AS "recordId",x.summary,x.at,x.reason,x.source,x.result,x.previous,x.current_state AS "current"' +
        where +
        ' ORDER BY x.at DESC,x.id' +
        (exporting ? '' : ' LIMIT $12 OFFSET $13'),
      exporting ? args : [...args, q.pageSize, (q.page - 1) * q.pageSize]
    )
    for (const item of items) {
      for (const k of ['previous', 'current']) {
        const state = item[k] as Record<string, unknown> | null
        const fields = []
        if (typeof state?.enabled === 'boolean') fields.push(state.enabled ? '啟用' : '停用')
        if (typeof state?.version === 'number') fields.push('版本 ' + state.version)
        if (Array.isArray(state?.permissions))
          fields.push('權限 ' + state.permissions.length + ' 項')
        if (typeof state?.companyWide === 'boolean')
          fields.push(state.companyWide ? '全公司' : '指定部門')
        item[k] = fields.join(' · ') || null
      }
      for (const key of ['summary', 'reason']) {
        if (typeof item[key] === 'string')
          item[key] = item[key].replace(/[A-Z][12]\d{8}|\d{8,}|[-+]?\d{1,3}\.\d{4,}/gi, '＊＊＊')
      }
    }
    if (detail) {
      if (!items.length) throw new ApiError(404, '查無紀錄')
      return items[0]
    }
    return { items, total, page: q.page, pageSize: q.pageSize }
  }
  api.get('/audit-events', (req) => audit(req))
  api.get('/audit-events/:id', (req) => audit(req, false, true))
  api.post('/audit-events/export', (req) => audit(req, true))
}
