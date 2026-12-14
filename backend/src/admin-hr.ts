import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { adminWrite } from './admin-contract.js'
import { moveImpact, rollupOrg, type OrgUnit } from './admin-org-scope.js'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import { adminIdentity, lockGrantChanges, type AdminIdentity } from './admin-scope.js'
import { ApiError } from './errors.js'
import { audit } from './audit.js'
import { createUnit, updateUnit, createPosition, editPosition } from './organization.js'
import { createSchema, createEmployeeProfile, updateEmployment } from './employees.js'
import { passwordHash } from './employee-session.js'
import { taipeiDate } from './probation.js'
import { paging, idSchema } from './finance-scope.js'

const name = z.string().trim().min(1).max(120)
const reason = z.string().trim().min(1).max(500)
const kind = z.enum(['companies', 'departments', 'teams'])
const units = {
  companies: 'company',
  departments: 'department',
  teams: 'team',
} as const
const actor = (u: AdminIdentity) => ({
  actor: 'admin:' + u.id,
  role: 'dev-admin' as const,
})
export function may(u: AdminIdentity, key: string, company: number, department: number | null) {
  return (
    u.grants.some((g) => g.permission === key && g.companyId === company) ||
    u.departmentGrants.some(
      (g) => g.permission === key && g.companyId === company && g.departmentId === department
    )
  )
}
export const scoped = (
  alias: string,
  permission = '$2'
) => `EXISTS (SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission=${permission}
  AND g.company_id=${alias}.company_id AND (g.department_id IS NULL OR g.department_id=${alias}.department_id))`
const sensitive = scoped('e', "'people.sensitive'")
const employeeSelect = (detail = false) => `SELECT e.id,e.employee_no AS "employeeNo",e.version,
 e.phone,e.messenger,e.employment_stage AS "employmentStage",e.probation_end_date::text AS "probationEndDate",
 m.name AS supervisor,m.id AS "supervisorId",
 CASE WHEN ${sensitive} THEN e.birthday::text END AS birthday,
 ${
   detail
     ? `e.profile_note AS note,CASE WHEN ${sensitive} THEN e.national_id END AS "nationalId",
 CASE WHEN ${sensitive} THEN e.emergency_contact_name END AS "emergencyContactName",
 CASE WHEN ${sensitive} THEN e.emergency_contact_phone END AS "emergencyContactPhone",`
     : ''
 }
 coalesce((SELECT a.remote AND coalesce(a.remote_until,'infinity'::date)>=(now() AT TIME ZONE 'Asia/Taipei')::date
 FROM employee_attendance_access a WHERE a.employee_id=e.id AND a.starts<=(now() AT TIME ZONE 'Asia/Taipei')::date ORDER BY a.inherited,a.starts DESC LIMIT 1),false) AS remote,e.name,e.nickname,e.title,e.email,e.status,e.hire_date::text AS "hireDate",
  e.team_id AS "teamId",e.position_id AS "positionId",e.is_team_leader AS "isTeamLeader",e.is_department_head AS "isDepartmentHead",
  c.name AS company,d.name AS department,t.name AS team,e.company_id AS "companyId",e.department_id AS "departmentId",
  CASE WHEN cred.employee_id IS NULL THEN '未開通' WHEN cred.enabled THEN '已開通' ELSE '停用' END AS "accountStatus"
  FROM employees e JOIN companies c ON c.id=e.company_id JOIN departments d ON d.id=e.department_id
  LEFT JOIN employees m ON m.id=e.supervisor_id AND ${scoped('m')} LEFT JOIN teams t ON t.id=e.team_id LEFT JOIN employee_credentials cred ON cred.employee_id=e.id`
export function registerAdminHr(
  api: FastifyInstance,
  db: Database,
  who: (r: FastifyRequest) => AdminIdentity,
  v2 = false
) {
  async function write<T>(
    req: FastifyRequest,
    fn: (tx: SqlExecutor, u: AdminIdentity) => Promise<T>
  ) {
    if (v2) return adminWrite(db, req, fn)
    return db.transaction(async (tx) => {
      await lockGrantChanges(tx)
      return fn(tx, await adminIdentity(tx, who(req)))
    })
  }
  async function allCompanies(tx: SqlExecutor, u: AdminIdentity) {
    const companies = await tx.query<{ id: number }>('SELECT id FROM companies')
    return (
      companies.length > 0 &&
      companies.every(
        (c) =>
          may(u, 'organization.positions', c.id, null) && may(u, 'organization.view', c.id, null)
      )
    )
  }
  api.post('/hr/positions', async (req, reply) => {
    const input = z.strictObject({ name }).parse(req.body)
    const position = await write(req, async (tx, u) => {
      if (!(await allCompanies(tx, u))) throw new ApiError(403, '共用職務須具備各公司的職務維護權')
      return createPosition(tx, actor(u), input.name)
    })
    return reply.code(201).send({ id: position.id })
  })
  async function snapshot(req: FastifyRequest, purpose: 'people' | 'organization', asOf: string) {
    const u = who(req)
    const key = purpose + '.view'
    if (![...u.grants, ...u.departmentGrants].some((g) => g.permission === key))
      throw new ApiError(403, '缺少查看權')
    const args = [u.id, key]
    const companies = await db.query<OrgUnit>(
      `SELECT id,name,code,status,version FROM companies c WHERE EXISTS
      (SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission=$2 AND g.company_id=c.id) ORDER BY name,id`,
      args
    )
    const departments = await db.query<OrgUnit & { companyId: number; parentId: number | null }>(
      `SELECT d.id,d.name,d.status,d.code,d.version,d.company_id AS "companyId",d.parent_department_id AS "parentId"
      FROM (SELECT *,id AS department_id FROM departments) d WHERE ${scoped('d')} ORDER BY d.name,d.id`,
      args
    )
    const teams = await db.query<OrgUnit & { departmentId: number }>(
      `SELECT t.id,t.name,t.code,t.status,t.version,t.department_id AS "departmentId" FROM
      (SELECT t.*,d.company_id FROM teams t JOIN departments d ON d.id=t.department_id) t WHERE ${scoped('t')} ORDER BY t.name,t.id`,
      args
    )
    const initialGroups =
      purpose === 'organization'
        ? await db.query(
            `SELECT DISTINCT g.id,g.name,a.company_id AS "companyId"
      FROM permission_groups g JOIN admin_group_assignments a ON a.group_id=g.id AND a.enabled AND a.company_wide
      WHERE g.enabled AND a.account_id=$1 AND EXISTS (SELECT 1 FROM group_permissions p WHERE p.group_id=g.id
      AND p.permission='organization.manage') AND EXISTS (SELECT 1 FROM group_permissions v WHERE v.group_id=g.id AND v.permission='organization.view') ORDER BY g.name,g.id`,
            [u.id]
          )
        : []
    const positions = await db.query<OrgUnit>(
      'SELECT id,name,code,status,version FROM positions ORDER BY name,id'
    )
    return {
      ...(await rollupOrg(db, u, asOf, companies, departments, teams, positions, key)),
      initialGroups,
      canEditPositions: purpose === 'organization' && (await allCompanies(db, u)),
      asOf,
    }
  }
  const date = z.iso.date().default(taipeiDate)
  api.get('/hr/organization', async (req) => {
    const q = z
      .object({
        purpose: z.enum(['organization', 'people']).default('organization'),
        asOf: date,
      })
      .parse(req.query)
    return snapshot(req, q.purpose, q.asOf)
  })
  async function create(req: FastifyRequest, reply: FastifyReply, k: keyof typeof units) {
    const data = z
      .strictObject({
        name,
        companyId: idSchema,
        departmentId: idSchema.optional(),
        parentId: idSchema.nullable().optional(),
        parentDepartmentId: idSchema.nullable().optional(),
        initialGroupId: idSchema.optional(),
      })
      .parse(req.body)
    if (data.parentId !== undefined && data.parentDepartmentId !== undefined)
      throw new ApiError(422, '上層部門重複指定')
    const item = await write(req, async (tx, u) => {
      const key = 'organization.manage'
      if (
        !may(
          u,
          'organization.view',
          data.companyId,
          k === 'teams' ? (data.departmentId ?? null) : null
        ) ||
        !may(u, key, data.companyId, k === 'teams' ? (data.departmentId ?? null) : null)
      )
        throw new ApiError(403, '缺少該組織的維護權')
      if (k === 'companies') {
        if (
          !(
            await tx.query("SELECT 1 FROM companies WHERE id=$1 AND status='active' FOR SHARE", [
              data.companyId,
            ])
          ).length
        )
          throw new ApiError(422, '請選擇啟用中的來源公司')
        if (
          !may(u, 'organization.createCompany', data.companyId, null) ||
          !may(u, 'system.users.assign', data.companyId, null)
        )
          throw new ApiError(403, '缺少公司建立或初始指派權')
        const [group] = await tx.query(
          `SELECT g.id FROM permission_groups g JOIN admin_group_assignments a ON a.group_id=g.id
          WHERE a.account_id=$1 AND a.company_id=$2 AND g.id=$3 AND a.company_wide AND a.enabled AND g.enabled
          AND EXISTS(SELECT 1 FROM group_permissions p WHERE p.group_id=g.id AND p.permission='organization.manage') AND EXISTS (SELECT 1 FROM group_permissions v WHERE v.group_id=g.id AND v.permission='organization.view')`,
          [u.id, data.companyId, data.initialGroupId ?? null]
        )
        if (!group) throw new ApiError(422, '請指定本人目前使用的全公司組織管理群組')
        const company = await createUnit(tx, actor(u), 'company', {
          name: data.name,
        })
        const [assignment] = await tx.query(
          'INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES($1,$2,$3,true) RETURNING id',
          [u.id, group.id, company.id]
        )
        await audit(
          tx,
          actor(u),
          'create',
          'admin_group_assignment',
          String(assignment!.id),
          {},
          {
            accountId: u.id,
            groupId: group.id,
            companyId: company.id,
            companyWide: true,
          },
          '新公司初始指派'
        )
        return company
      }
      if (
        k === 'teams' &&
        !(
          await tx.query('SELECT 1 FROM departments WHERE id=$1 AND company_id=$2', [
            data.departmentId ?? null,
            data.companyId,
          ])
        ).length
      )
        throw new ApiError(422, '請選擇該公司的部門')
      return createUnit(tx, actor(u), units[k], {
        name: data.name,
        companyId: k === 'departments' ? data.companyId : undefined,
        departmentId: data.departmentId,
        parentDepartmentId: data.parentId !== undefined ? data.parentId : data.parentDepartmentId,
      })
    })
    return reply.code(201).send({ id: item.id })
  }
  type Kind = keyof typeof units | 'positions'
  async function patch(
    req: FastifyRequest,
    k: Kind,
    action: 'edit' | 'enable' | 'disable' | 'move' | 'preview' = 'edit'
  ) {
    const id = idSchema.parse((req.params as { id: string }).id)
    const moving = action === 'move' || action === 'preview'
    const input = z
      .strictObject({
        name: name.optional(),
        status: z.enum(['active', 'inactive']).optional(),
        version: v2 ? idSchema : idSchema.optional(),
        reason: action === 'preview' ? reason.optional() : reason,
        parentId: idSchema.nullable().optional(),
        parentDepartmentId: idSchema.nullable().optional(),
        previewToken: z.string().optional(),
      })
      .parse(req.body)
    if (input.parentId !== undefined && input.parentDepartmentId !== undefined)
      throw new ApiError(422, '上層部門重複指定')
    const parent = input.parentId !== undefined ? input.parentId : input.parentDepartmentId
    if (
      (moving && parent === undefined) ||
      (parent !== undefined && (k !== 'departments' || (v2 && !moving))) ||
      (action === 'edit' &&
        input.name === undefined &&
        input.status === undefined &&
        parent === undefined)
    )
      throw new ApiError(422, '請使用部門移動功能變更上層，或填寫要更新的資料')
    const change = {
      name: input.name,
      status:
        action === 'enable'
          ? ('active' as const)
          : action === 'disable'
            ? ('inactive' as const)
            : input.status,
      reason: input.reason ?? '',
      parentDepartmentId: parent,
    }
    return write(req, async (tx, u) => {
      const query = {
        companies:
          'SELECT id AS company,NULL::integer AS dept,version FROM companies WHERE id=$1 FOR UPDATE',
        departments:
          'SELECT company_id AS company,id AS dept,version FROM departments WHERE id=$1 FOR UPDATE',
        teams:
          'SELECT d.company_id AS company,d.id AS dept,t.version FROM teams t JOIN departments d ON t.department_id=d.id WHERE t.id=$1 FOR UPDATE OF t',
        positions:
          'SELECT NULL::integer AS company,NULL::integer AS dept,version FROM positions WHERE id=$1 FOR UPDATE',
      }[k]
      if (k === 'positions' && !(await allCompanies(tx, u)))
        throw new ApiError(403, '共用職務須具備各公司的職務維護權')
      const [row] = await tx.query<{
        company: number
        dept: number | null
        version: number
      }>(query, [id])
      if (!row || (k !== 'positions' && !may(u, 'organization.view', row.company, row.dept)))
        throw new ApiError(404, '找不到組織資料')
      if (
        k !== 'positions' &&
        (!may(u, 'organization.manage', row.company, row.dept) ||
          (parent !== undefined &&
            (!may(u, 'organization.manage', row.company, null) ||
              !may(u, 'organization.view', row.company, null))))
      )
        throw new ApiError(403, '缺少組織維護權或移動範圍不足')
      if (!v2 && parent !== undefined) {
        const [existing] = await tx.query(
          'SELECT parent_department_id FROM departments WHERE id=$1',
          [id]
        )
        if (parent !== existing?.parent_department_id)
          throw new ApiError(409, '請重新整理後使用部門移動預覽')
      }
      if (v2 && row.version !== input.version) throw new ApiError(409, '資料已變更，請重新整理')
      if (moving) {
        const impact = await moveImpact(tx, u, row.company, id, parent!)
        if (action === 'preview') return impact
        if (impact.previewToken !== input.previewToken)
          throw new ApiError(409, '組織或權限已變動，請重新預覽')
      }
      if (k === 'positions') await editPosition(tx, actor(u), id, change)
      else await updateUnit(tx, actor(u), units[k], id, change)
      return { ok: true }
    })
  }
  if (v2) {
    for (const k of ['companies', 'departments', 'teams', 'positions'] as const) {
      const path = '/hr/' + k
      if (k !== 'positions') api.post(path, (req, reply) => create(req, reply, k))
      api.get(path, async (req) => {
        const q = paging
          .extend({
            asOf: date,
            keyword: z.string().trim().max(120).optional(),
            search: z.string().trim().max(120).default(''),
            companyId: idSchema.optional(),
            parentId: idSchema.optional(),
            departmentId: idSchema.optional(),
            status: z.enum(['active', 'inactive']).optional(),
          })
          .parse(req.query)
        const org = await snapshot(req, 'organization', q.asOf)
        const list = org[k].filter((row) => {
          const dept = 'departmentId' in row ? row.departmentId : row.id
          const company =
            'companyId' in row
              ? row.companyId
              : k === 'teams'
                ? org.departments.find((d) => d.id === dept)?.companyId
                : row.id
          return (
            (!q.status || q.status === row.status) &&
            (!q.companyId || q.companyId === company) &&
            (!q.departmentId || q.departmentId === dept) &&
            (!q.parentId || ('parentId' in row && q.parentId === row.parentId)) &&
            (row.code + ' ' + row.name)
              .toLowerCase()
              .includes((q.keyword ?? q.search).toLowerCase())
          )
        })
        return {
          items: list.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
          total: list.length,
          page: q.page,
          pageSize: q.pageSize,
        }
      })
      api.get(path + '/:id', async (req) => {
        const id = idSchema.parse((req.params as { id: string }).id)
        const row = (await snapshot(req, 'organization', taipeiDate()))[k].find((r) => r.id === id)
        if (!row) throw new ApiError(404, '找不到組織資料')
        return row
      })
      api.patch(path + '/:id', (req) => patch(req, k))
      for (const action of ['enable', 'disable'] as const)
        api.post(path + '/:id/' + action, (req) => patch(req, k, action))
    }
    api.post('/hr/departments/:id/move/preview', (req) => patch(req, 'departments', 'preview'))
    api.post('/hr/departments/:id/move', (req) => patch(req, 'departments', 'move'))
  } else {
    api.patch('/hr/positions/:id', (req) => patch(req, 'positions'))
    api.post('/hr/organization/:kind', (req, reply) =>
      create(req, reply, kind.parse((req.params as { kind: string }).kind))
    )
    api.patch('/hr/organization/:kind/:id', (req) =>
      patch(req, kind.parse((req.params as { kind: string }).kind))
    )
  }
  api.get('/hr/employees', async (req) => {
    const { page, pageSize, search, departmentId, companyId, teamId, status } = paging
      .extend({
        companyId: idSchema.optional(),
        teamId: idSchema.optional(),
        status: z.enum(['active', 'departed', 'on_leave']).optional(),
        departmentId: idSchema.optional(),
        search: z.string().trim().max(120).default(''),
      })
      .parse(req.query)
    const u = who(req)
    if (![...u.grants, ...u.departmentGrants].some((g) => g.permission === 'people.view'))
      throw new ApiError(403, '缺少人員查看權')
    const where = ` WHERE ${scoped('e')} AND concat_ws(' ',e.employee_no,e.name,e.nickname) ILIKE '%'||$3||'%' AND ($4::integer IS NULL OR e.department_id=$4) AND ($5::int IS NULL OR e.company_id=$5) AND ($6::int IS NULL OR e.team_id=$6) AND ($7::text IS NULL OR e.status::text=$7)`
    const args = [
      u.id,
      'people.view',
      search,
      departmentId ?? null,
      companyId ?? null,
      teamId ?? null,
      status ?? null,
    ]
    const [count] = await db.query<{ total: number }>(
      `SELECT count(*)::int AS total,count(*) FILTER (WHERE status='active' AND hire_date<=(now() AT TIME ZONE 'Asia/Taipei')::date)::int AS active,
 count(*) FILTER (WHERE status='active' AND employment_stage='probation' AND hire_date<=(now() AT TIME ZONE 'Asia/Taipei')::date)::int AS probation FROM employees e` +
        where,
      args
    )
    const items = await db.query(
      employeeSelect() + where + ' ORDER BY e.employee_no,e.id LIMIT $8 OFFSET $9',
      [...args, pageSize, (page - 1) * pageSize]
    )
    return { items, ...count!, page, pageSize }
  })
  api.get('/hr/employees/:id', async (req) => {
    const [row] = await db.query(employeeSelect(true) + ` WHERE ${scoped('e')} AND e.id=$3`, [
      who(req).id,
      'people.view',
      (req.params as { id: string }).id,
    ])
    if (!row) throw new ApiError(404, '找不到員工')
    return row
  })
  api.post('/hr/employees', async (req, reply) => {
    const raw = req.body as Record<string, unknown>
    const { employeeNo, loginEmail, managerId, ...input } = raw
    if (v2 && input.password !== undefined)
      throw new ApiError(422, '請先建立員工主檔，再另外開通帳號')
    const { password, note, ...employee } = createSchema
      .extend({
        note: z.string().trim().max(1000).default(''),
        password: v2 ? z.undefined().optional() : z.string().min(12).max(128),
      })
      .parse(
        v2
          ? {
              ...input,
              supervisorId: managerId ?? input.supervisorId,
              id: employeeNo,
              email: loginEmail,
            }
          : raw
      )
    if (!v2 && !employee.email) throw new ApiError(422, '請填寫登入信箱')
    const number = employee.id
    if (v2) employee.id = randomUUID().replaceAll('-', '')
    const created = await write(req, async (tx, u) => {
      if (
        employee.status !== 'active' ||
        employee.title ||
        (employee.isTeamLeader && !employee.teamId)
      )
        throw new ApiError(422, '請選擇正確的任職資料')
      if (
        (employee.birthday ||
          employee.nationalId ||
          employee.emergencyContactName ||
          employee.emergencyContactPhone) &&
        !may(u, 'people.sensitive', employee.companyId, employee.departmentId)
      )
        throw new ApiError(403, '缺少敏感資料權限')
      if (
        !may(u, 'people.view', employee.companyId, employee.departmentId) ||
        !may(u, 'people.create', employee.companyId, employee.departmentId)
      )
        throw new ApiError(403, '缺少此部門建檔權')
      if (
        employee.supervisorId &&
        !(
          await tx.query(
            `SELECT 1 FROM employees e WHERE ${scoped('e')} AND e.id=$3 AND e.company_id=$4 AND e.status='active'`,
            [u.id, 'people.view', employee.supervisorId, employee.companyId]
          )
        ).length
      )
        throw new ApiError(422, '請選擇可查看的同公司主管')
      await createEmployeeProfile(tx, actor(u), employee, number)
      await tx.query('UPDATE employees SET employee_no=$2,profile_note=$3 WHERE id=$1', [
        employee.id,
        number,
        note,
      ])
      await tx.query(
        'INSERT INTO employee_numbers(company_id,employee_no,employee_id) VALUES($1,$2,$3)',
        [employee.companyId, number, employee.id]
      )
      await tx.query(
        "INSERT INTO employment_terms(employee_id,employee_no,company_id,department_id,from_date,source_event) VALUES($1,$2,$3,$4,$5,'hire')",
        [employee.id, number, employee.companyId, employee.departmentId, employee.hireDate]
      )
      if (!v2) {
        if (!may(u, 'people.activate', employee.companyId, employee.departmentId) &&
            !may(u, 'people.credentials', employee.companyId, employee.departmentId))
          throw new ApiError(403, '缺少員工帳號開通權')
        await tx.query('INSERT INTO employee_credentials(employee_id,password_hash) VALUES($1,$2)', [
          employee.id,
          await passwordHash(password!),
        ])
        await audit(tx, actor(u), 'provision', 'employee_account', employee.id, {}, { enabled: true })
      }
      return {
        id: employee.id,
        employeeId: employee.id,
        employeeNo: number,
        credentialStatus: v2 ? 'unprovisioned' : 'enabled',
      }
    })
    return reply.code(201).send(created)
  })
  api.patch('/hr/employees/:id', async (req) => {
    const id = (req.params as { id: string }).id
    const data = createSchema
      .pick({
        name: true,
        nickname: true,
        phone: true,
        messenger: true,
        birthday: true,
        nationalId: true,
        emergencyContactName: true,
        emergencyContactPhone: true,
        probationEndDate: true,
      })
      .partial()
      .extend({
        loginEmail: z
          .email()
          .transform((v) => v.toLowerCase())
          .optional(),
        note: z.string().trim().max(1000).optional(),
        reason,
        version: idSchema,
      })
      .parse(req.body)
    return write(req, async (tx, u) => {
      const [row] = await tx.query<{
        company_id: number
        department_id: number
        version: number
      }>('SELECT version,company_id,department_id FROM employees WHERE id=$1 FOR UPDATE', [id])
      if (!row || !may(u, 'people.view', row.company_id, row.department_id))
        throw new ApiError(404, '找不到員工')
      if (!may(u, 'people.edit', row.company_id, row.department_id))
        throw new ApiError(403, '缺少員工編輯權')
      if (row.version !== data.version) throw new ApiError(409, '員工資料已變動，請重新整理')
      if (
        ['nationalId', 'birthday', 'emergencyContactName', 'emergencyContactPhone'].some((k) =>
          Object.hasOwn(req.body as object, k)
        ) &&
        !may(u, 'people.sensitive', row.company_id, row.department_id)
      )
        throw new ApiError(403, '缺少敏感資料權限')
      if (data.loginEmail && !may(u, 'people.activate', row.company_id, row.department_id))
        throw new ApiError(403, '缺少登入信箱維護權')
      const { reason: why, note, version, loginEmail, ...changes } = data
      const supplied = Object.fromEntries(
        Object.entries(changes).filter(([key]) => Object.hasOwn(req.body as object, key))
      )
      if (loginEmail) supplied.email = loginEmail
      if (note !== undefined)
        await tx.query('UPDATE employees SET profile_note=$2 WHERE id=$1', [id, note])
      await updateEmployment(tx, actor(u), id, supplied, why, taipeiDate(), false)
      return { ok: true }
    })
  })
  api.post(
    v2 ? '/hr/employees/:id/credentials/:action' : '/hr/employees/:id/credentials',
    async (req) => {
      const id = (req.params as { id: string }).id
      const data = z
        .strictObject({
          action: z.enum(['provision', 'reset', 'reset-password', 'enable', 'disable']),
          version: idSchema.optional(),
          email: z.email().optional(),
          password: z.string().min(12).max(128).optional(),
          reason,
        })
        .parse(
          v2
            ? { ...(req.body as object), action: (req.params as { action: string }).action }
            : req.body
        )
      return write(req, async (tx, u) => {
        const [e] = await tx.query<{
          company_id: number
          department_id: number
          email: string
          status: string
          version: number
        }>(
          'SELECT version,company_id,department_id,email,status FROM employees WHERE id=$1 FOR UPDATE',
          [id]
        )
        if (!e || !may(u, 'people.view', e.company_id, e.department_id))
          throw new ApiError(404, '找不到員工')
        if (
          (v2 ||
            !['reset', 'provision'].includes(data.action) ||
            !may(u, 'people.credentials', e.company_id, e.department_id)) &&
          !may(
            u,
            data.action === 'provision'
              ? 'people.activate'
              : data.action.startsWith('reset')
                ? 'people.reset'
                : 'people.status',
            e.company_id,
            e.department_id
          )
        )
          throw new ApiError(403, '缺少員工帳號維護權')
        if (e.status === 'departed') throw new ApiError(409, '員工已離職')
        const [account] = await tx.query(
          'SELECT enabled FROM employee_credentials WHERE employee_id=$1 FOR UPDATE',
          [id]
        )
        if (v2 && e.version !== data.version) throw new ApiError(409, '帳號已變動，請重新整理')
        if (data.action === 'enable' || data.action === 'disable') {
          const enabled = data.action === 'enable'
          if (!account || account.enabled === enabled) throw new ApiError(409, '請確認目前帳號狀態')
          await tx.query('UPDATE employee_credentials SET enabled=$2 WHERE employee_id=$1', [
            id,
            enabled,
          ])
        } else {
          const hash = await passwordHash(z.string().min(12).max(128).parse(data.password))
          if (data.action === 'provision') {
            if (account) throw new ApiError(409, '員工帳號已開通')
            const email = z
              .email()
              .parse(data.email ?? e.email)
              .toLowerCase()
            await tx.query('UPDATE employees SET email=$2 WHERE id=$1', [id, email])
            await tx.query(
              'INSERT INTO employee_credentials(employee_id,password_hash) VALUES($1,$2)',
              [id, hash]
            )
          } else {
            if (!account?.enabled) throw new ApiError(409, '請先確認員工帳號狀態')
            await tx.query(
              'UPDATE employee_credentials SET password_hash=$2,failures=0,locked_until=NULL WHERE employee_id=$1',
              [id, hash]
            )
            await tx.query('DELETE FROM employee_sessions WHERE employee_id=$1', [id])
          }
        }
        await tx.query('UPDATE employees SET version=version+1 WHERE id=$1', [id])
        await audit(
          tx,
          actor(u),
          data.action,
          'employee_account',
          id,
          {},
          { enabled: data.action !== 'disable' },
          data.reason
        )
        return { ok: true }
      })
    }
  )
}
