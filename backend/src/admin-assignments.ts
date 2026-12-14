import { adminWrite } from './admin-contract.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import { type AdminIdentity } from './admin-scope.js'
import { ApiError } from './errors.js'
import { idSchema } from './finance-scope.js'

const department = z.strictObject({ id: idSchema, includeDescendants: z.boolean().default(false) })
const fields = z.strictObject({
  groupId: idSchema,
  companyId: idSchema,
  companyWide: z.boolean(),
  departments: z.array(department).max(1000),
  reason: z.string().trim().min(1).max(500)
})
type Scope = Pick<z.infer<typeof fields>, 'companyId' | 'companyWide' | 'departments'>
type Assignment = Scope & {
  id: number
  groupId: number
  groupName: string
  company: string
  version: number
  permissions: string[]
}
type Group = {
  id: number
  name: string
  permissions: string[]
  companies: number[]
  enabled: boolean
}
const can = (u: AdminIdentity, c: number, p: string) =>
  u.grants.some((g) => g.companyId === c && g.permission === p)
const managed = (u: AdminIdentity, c: number) =>
  can(u, c, 'system.users.assign') && can(u, c, 'system.users.view')
function covers(u: AdminIdentity, s: Scope, permissions: string[]) {
  return (
    managed(u, s.companyId) &&
    permissions.every(
      (p) =>
        can(u, s.companyId, p) ||
        (!s.companyWide &&
          s.departments.length > 0 &&
          s.departments.every((d) =>
            u.departmentGrants.some(
              (g) =>
                g.companyId === s.companyId &&
                g.permission === p &&
                g.departmentId === d.id &&
                (!d.includeDescendants || g.inheritable)
            )
          ))
    )
  )
}

const groupSelect = `SELECT g.id,g.name,g.enabled,ARRAY(SELECT p.permission FROM group_permissions p WHERE p.group_id=g.id) AS permissions,
  ARRAY(SELECT a.company_id FROM admin_group_assignments a WHERE a.group_id=g.id AND a.enabled
    UNION SELECT g.created_for_company_id WHERE g.created_for_company_id IS NOT NULL) AS companies
  FROM permission_groups g`
const rowSelect = `SELECT a.id,a.version,a.group_id AS "groupId",g.name AS "groupName",a.company_id AS "companyId",c.name AS company,
  a.company_wide AS "companyWide",g.enabled AS "groupEnabled",ARRAY(SELECT permission FROM group_permissions p WHERE p.group_id=g.id) AS permissions,
  COALESCE((SELECT json_agg(json_build_object('id',d.department_id,'includeDescendants',d.include_descendants) ORDER BY d.department_id)
    FROM admin_assignment_departments d WHERE d.assignment_id=a.id),'[]') AS departments
  FROM admin_group_assignments a JOIN permission_groups g ON g.id=a.group_id JOIN companies c ON c.id=a.company_id`
async function account(tx: SqlExecutor, id: number, u: AdminIdentity, lock = false) {
  const ids = u.grants.filter((g) => g.permission === 'system.users.view').map((g) => g.companyId)
  if (!ids.length) throw new ApiError(403, '缺少帳號查看權')
  const [row] = await tx.query<{ company_id: number }>(
    `SELECT company_id FROM admin_accounts WHERE id=$1 AND company_id=ANY($2::int[])` +
      (lock ? ' FOR UPDATE' : ''),
    [id, ids]
  )
  if (!row) throw new ApiError(404, '找不到帳號')
  return row.company_id
}
const params = z.object({ id: idSchema, assignmentId: idSchema.optional() })
const path = '/users/:id/group-assignments'
export function registerAdminAssignments(
  api: FastifyInstance,
  db: Database,
  identity: (r: FastifyRequest) => AdminIdentity
) {
  api.get(path, async (req) => {
    const u = identity(req),
      { id } = params.parse(req.params),
      home = await account(db, id, u)
    const visible = u.grants.filter((g) => g.permission === 'system.users.view')
    const targetCompanies = visible.filter((g) => managed(u, home) && managed(u, g.companyId))
    const ids = visible.map((g) => g.companyId),
      target = targetCompanies.map((g) => g.companyId)
    const rows = await db.query<Assignment>(
      rowSelect +
        ' WHERE a.enabled AND a.account_id=$1 AND a.company_id=ANY($2::int[]) ORDER BY a.id',
      [id, ids]
    )
    const departments = await db.query<{
      id: number
      companyId: number
      name: string
      parentId: number | null
      active: boolean
    }>(
      `SELECT id,company_id AS "companyId",name,parent_department_id AS "parentId",status='active' AS active
      FROM departments WHERE company_id=ANY($1::int[]) ORDER BY name,id`,
      [ids]
    )
    const groups = target.length
      ? await db.query<Group>(
          'SELECT * FROM (' +
            groupSelect +
            ') grp WHERE enabled AND companies && $1::int[] ORDER BY name,id',
          [target]
        )
      : []
    return {
      items: rows.map(({ permissions, ...r }) => ({
        ...r,
        editable: managed(u, home) && covers(u, r, permissions)
      })),
      departments,
      companies: targetCompanies.map((g) => ({ id: g.companyId, name: g.company })),
      groups: groups.map((g) => ({ id: g.id, name: g.name, permissions: g.permissions }))
    }
  })
  async function write(req: FastifyRequest, create: boolean) {
    const { id, assignmentId } = params.parse(req.params)
    const reason = z.string().trim().min(1).max(500)
    const payload = create
      ? fields.parse(req.body)
      : z
          .union([
            fields.extend({ version: idSchema }),
            z.strictObject({ version: idSchema, revoke: z.literal(true), reason })
          ])
          .parse(req.body)
    return adminWrite(db, req, async (tx, u) => {
      const home = await account(tx, id, u, true)
      if (!managed(u, home)) throw new ApiError(403, '缺少此帳號的指派權')
      const [before] = create
        ? []
        : await tx.query<Assignment>(
            rowSelect + ' WHERE a.enabled AND a.id=$1 AND a.account_id=$2',
            [assignmentId, id]
          )
      if (!create && !before) throw new ApiError(404, '找不到指派')
      const groupIds = [
        ...new Set(
          [before?.groupId, 'groupId' in payload ? payload.groupId : undefined].filter(
            (v): v is number => v !== undefined
          )
        )
      ].sort((a, b) => a - b)
      await tx.query(
        'SELECT id FROM permission_groups WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE',
        [groupIds]
      )
      const groups = await tx.query<Group>(groupSelect + ' WHERE g.id=ANY($1::int[])', [groupIds])
      if (before) {
        if (!covers(u, before, groups.find((g) => g.id === before.groupId)!.permissions))
          throw new ApiError(403, '無權修改原指派範圍')
        if (!('version' in payload) || before.version !== payload.version)
          throw new ApiError(409, '指派已變更，請重新載入')
      }
      let resultId = before?.id
      if ('revoke' in payload) {
        await tx.query(
          'UPDATE admin_group_assignments SET enabled=false,version=version+1 WHERE id=$1',
          [resultId]
        )
      } else {
        const g = groups.find((g) => g.id === payload.groupId)
        if (
          !g?.enabled ||
          !g.companies.some((c) => managed(u, c)) ||
          !covers(u, payload, g.permissions)
        )
          throw new ApiError(403, '群組未啟用或超出可委派範圍')
        const selected = payload.departments.map((d) => d.id)
        if (payload.companyWide !== !selected.length || new Set(selected).size !== selected.length)
          throw new ApiError(422, '請選擇全公司或至少一個不同部門')
        const valid = await tx.query(
          "SELECT id FROM departments WHERE company_id=$1 AND status='active' AND id=ANY($2::int[]) FOR SHARE",
          [payload.companyId, selected]
        )
        if (valid.length !== selected.length) throw new ApiError(422, '部門須啟用並屬於所選公司')
        const siblings = await tx.query<Assignment>(
          rowSelect +
            ' WHERE a.enabled AND a.account_id=$1 AND a.company_id=$2 AND a.group_id=$3 AND a.company_wide=$4 AND a.id<>$5',
          [id, payload.companyId, payload.groupId, payload.companyWide, before?.id ?? 0]
        )
        if (
          siblings.some(
            (a) =>
              a.departments.length === selected.length &&
              a.departments.every((d) =>
                payload.departments.some(
                  (p) => p.id === d.id && p.includeDescendants === d.includeDescendants
                )
              )
          )
        )
          throw new ApiError(409, '此帳號已有相同的群組與範圍指派')
        if (before) {
          await tx.query('DELETE FROM admin_assignment_departments WHERE assignment_id=$1', [
            before.id
          ])
          await tx.query(
            'UPDATE admin_group_assignments SET group_id=$2,company_id=$3,company_wide=$4,version=version+1 WHERE id=$1',
            [before.id, payload.groupId, payload.companyId, payload.companyWide]
          )
        } else {
          const [row] = await tx.query<{ id: number }>(
            'INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES($1,$2,$3,$4) RETURNING id',
            [id, payload.groupId, payload.companyId, payload.companyWide]
          )
          resultId = row!.id
        }
        if (selected.length)
          await tx.query(
            `INSERT INTO admin_assignment_departments(assignment_id,company_id,department_id,include_descendants)
          SELECT $1,$2,d.id,d.include_descendants FROM unnest($3::int[],$4::boolean[]) AS d(id,include_descendants)`,
            [
              resultId,
              payload.companyId,
              selected,
              payload.departments.map((d) => d.includeDescendants)
            ]
          )
      }
      const [after] = await tx.query<Assignment>(rowSelect + ' WHERE a.id=$1', [resultId])
      await tx.query(
        `INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,before_summary,after_summary) VALUES($1,$2,'admin_group_assignment',$3,$4,$5::jsonb,$6::jsonb)`,
        [
          'admin:' + u.id,
          create ? 'create' : 'revoke' in payload ? 'revoke' : 'update',
          String(resultId),
          payload.reason,
          JSON.stringify(before ? { accountId: id, ...before } : {}),
          JSON.stringify({ accountId: id, ...after, enabled: !('revoke' in payload) })
        ]
      )
      return { id: resultId }
    })
  }
  api.post(path, async (req, reply) => reply.code(201).send(await write(req, true)))
  api.post(path + '/:assignmentId/revoke', (req) => {
    req.body = {
      ...z.strictObject({ version: idSchema, reason: z.string() }).parse(req.body),
      revoke: true
    }
    return write(req, false)
  })
  api.get(path + '/:assignmentId', async (req) => {
    const actor = identity(req),
      { id, assignmentId } = params.parse(req.params)
    await account(db, id, actor)
    const [row] = await db.query<Assignment>(
      rowSelect + ' WHERE a.id=$1 AND a.account_id=$2 AND a.enabled',
      [assignmentId, id]
    )
    if (!row || !can(actor, row.companyId, 'system.users.view'))
      throw new ApiError(404, '找不到指派')
    return row
  })
  api.patch(path + '/:assignmentId', (req) => write(req, false))
}
