import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { insertWithGeneratedCode } from './generated-code.js'
import type { Database, Row, SqlExecutor } from './db.js'
import { ApiError, sendError } from './errors.js'
import { audit } from './audit.js'
import { principal } from './security.js'

const name = z.string().trim().min(1).max(120)
const companyInput = z.strictObject({ name })
const seedableUnit = companyInput.extend({ seedKey: z.string().regex(/^DEMO_[A-Z_]{1,32}$/).optional() })
const parentDepartment = z.number().int().positive().nullable().optional()
const departmentInput = seedableUnit.extend({ companyId: z.number().int().positive(), parentDepartmentId: parentDepartment })
const teamInput = seedableUnit.extend({ departmentId: z.number().int().positive() })
const updateInput = z.strictObject({
  name: name.optional(), status: z.enum(['active', 'inactive']).optional(),
  reason: z.string().trim().min(1).max(500)
}).refine(x => x.name !== undefined || x.status !== undefined, '至少修改一個欄位')
const positiveId = z.coerce.number().int().positive()

type UnitKind = 'company' | 'department' | 'team'
const updateDepartmentInput = z.strictObject({
  name: name.optional(), status: z.enum(['active','inactive']).optional(), parentDepartmentId: parentDepartment,
  reason: z.string().trim().min(1).max(500)
}).refine(x=>x.name!==undefined || x.status!==undefined || x.parentDepartmentId!==undefined,'至少修改一個欄位')
const tables = { company: 'companies', department: 'departments', team: 'teams' } as const

async function activeParent(tx: SqlExecutor, kind: UnitKind, id: number) {
  const rows = await tx.query<{ status: string; company_id: number }>(`SELECT * FROM ${tables[kind]} WHERE id=$1 FOR SHARE`, [id])
  if (rows[0]?.status !== 'active') throw new ApiError(422, kind === 'company' ? '請先啟用所屬公司' : '請先啟用所屬部門')
  if (kind === 'department') await activeParent(tx, 'company', rows[0].company_id)
}

export async function createUnit(
  tx: SqlExecutor, actor: ReturnType<typeof principal>, kind: UnitKind,
  input: { name: string; companyId?: number; departmentId?: number; seedKey?: string; parentDepartmentId?:number|null }
) {
    if (kind === 'department') await activeParent(tx, 'company', input.companyId!)
    if (kind === 'team') await activeParent(tx, 'department', input.departmentId!)
    const parentColumn = kind === 'department' ? 'company_id' : kind === 'team' ? 'department_id' : null
    const parentId = input.companyId ?? input.departmentId
    const item = await insertWithGeneratedCode(code => tx.query<Row>(
      `INSERT INTO ${tables[kind]} (code,name,seed_key${parentColumn ? `,${parentColumn}` : ''})
       VALUES ($1,$2,$3${parentColumn ? ',$4' : ''})
       ON CONFLICT (${parentColumn ? parentColumn + ',' : ''}code) DO NOTHING RETURNING *`,
      [code, input.name, input.seedKey ?? null, ...(parentColumn ? [parentId] : [])]
    ))
    if(kind==='department' && input.parentDepartmentId){
      await setDepartmentParent(tx,Number(item.id),input.companyId!,input.parentDepartmentId)
      item.parent_department_id=input.parentDepartmentId
    }
    await audit(tx, actor, 'create', kind, String(item.id), {},
      { code: item.code, name: item.name, parentId: input.companyId ?? input.departmentId ?? null, ...(kind==='department'?{parentDepartmentId:input.parentDepartmentId??null}:{}) })
    return item
}

async function setDepartmentParent(tx:SqlExecutor,id:number,company:number,parent:number|null){
  if(parent!==null){
    const [target]=await tx.query('SELECT status FROM departments WHERE id=$1 AND company_id=$2 FOR SHARE',[parent,company])
    if(target?.status!=='active')throw new ApiError(422,'上層部門須啟用且屬於同一公司')
    const cycle=await tx.query(`WITH RECURSIVE ancestry(id,parent_department_id) AS (
      SELECT id,parent_department_id FROM departments WHERE id=$1 UNION
      SELECT d.id,d.parent_department_id FROM departments d JOIN ancestry a ON a.parent_department_id=d.id)
      SELECT 1 FROM ancestry WHERE id=$2`,[parent,id])
    if(cycle.length)throw new ApiError(422,'部門不可隸屬自己或自己的下層')
  }
  await tx.query('UPDATE departments SET parent_department_id=$2 WHERE id=$1',[id,parent])
}

export async function updateUnit(
  tx: SqlExecutor, actor: ReturnType<typeof principal>, kind: UnitKind, id: number,
  input: z.infer<typeof updateInput> & {parentDepartmentId?:number|null}
) {
    if(kind==='department'){
      // Serialize hierarchy changes within the company before locking individual departments.
      await tx.query('SELECT c.id FROM companies c JOIN departments d ON d.company_id=c.id WHERE d.id=$1 FOR UPDATE OF c',[id])
    }
    const rows = await tx.query<Row>(`SELECT * FROM ${tables[kind]} WHERE id=$1 FOR UPDATE`, [id])
    const before = rows[0]
    if (!before) throw new ApiError(404, '組織單位不存在')
    if(kind==='department' && input.parentDepartmentId!==undefined)
      await setDepartmentParent(tx,id,Number(before.company_id),input.parentDepartmentId)
    if (input.status === 'active') {
      if (kind === 'department') await activeParent(tx, 'company', Number(before.company_id))
      if(kind==='department' && (input.parentDepartmentId!==undefined?input.parentDepartmentId:before.parent_department_id))
        await activeParent(tx,'department',Number(input.parentDepartmentId??before.parent_department_id))
      if (kind === 'team') await activeParent(tx, 'department', Number(before.department_id))
    }
    if (input.status === 'inactive' && before.status === 'active') {
      const checks = kind === 'company'
        ? [['departments', 'company_id', 'status = \'active\''], ['employees', 'company_id', "status <> 'departed'"]]
        : kind === 'department'
          ? [['departments','parent_department_id',"status = 'active'"], ['teams', 'department_id', 'status = \'active\''], ['employees', 'department_id', "status <> 'departed'"]]
          : [['employees', 'team_id', "status <> 'departed'"]]
      for (const [table, column, condition] of checks) {
        const used = await tx.query(`SELECT 1 FROM ${table} WHERE ${column}=$1 AND ${condition} LIMIT 1`, [id])
        if (used.length) throw new ApiError(409, '仍有啟用的下層組織或在職員工，請先調整歸屬')
      }
    }
    const updated = await tx.query<Row>(
      `UPDATE ${tables[kind]} SET name=$2,status=$3 WHERE id=$1 RETURNING *`,
      [id, input.name ?? before.name, input.status ?? before.status]
    )
    const after = updated[0]!
    await audit(tx, actor, 'update', kind, String(id),
      { name: before.name, status: before.status, ...(kind==='department'?{parentDepartmentId:before.parent_department_id}:{}) },
      { name: after.name, status: after.status, ...(kind==='department'?{parentDepartmentId:after.parent_department_id}:{}) }, input.reason)
    return after
}

export async function createPosition(tx:SqlExecutor,actor:ReturnType<typeof principal>,name:string){
        const item = await insertWithGeneratedCode(code => tx.query<Row>(
          `INSERT INTO positions (code, name)
           VALUES ($1, $2)
           ON CONFLICT (code) DO NOTHING
           RETURNING id, code, name`,
          [code, name]
        ))
        await audit(tx, actor, 'create', 'position', String(item.id), {}, { name, code: item.code })
  return item
}
export async function editPosition(tx:SqlExecutor,actor:ReturnType<typeof principal>,id:number,input:z.infer<typeof updateInput>){
        const [before] = await tx.query('SELECT name,status FROM positions WHERE id=$1 FOR UPDATE', [id])
        if (!before) throw new ApiError(404, '職務不存在')
        const [after] = await tx.query(
          'UPDATE positions SET name=$2,status=$3 WHERE id=$1 RETURNING name,status',
          [id, input.name ?? before.name, input.status ?? before.status]
        )
        if (input.name && input.name !== before.name)
          await tx.query('UPDATE employees SET title=$2 WHERE position_id=$1', [id, input.name])
        await audit(tx, actor, 'update', 'position', String(id), before, after!, input.reason)
}

export function registerOrganization(app: FastifyInstance, db: Database) {
  const positionList = `SELECT p.id, p.code, p.name, p.status,
    (SELECT count(*)::int FROM employees e
     WHERE e.position_id = p.id AND e.status <> 'departed') AS "employeeCount"
    FROM positions p`
  app.get('/api/v1/positions', async (request, reply) => {
    try {
      principal(request)
      return await db.query(positionList + ' ORDER BY p.id')
    } catch (error) { return sendError(reply, error) }
  })
  app.post('/api/v1/positions', async (request, reply) => {
    try {
      const actor = principal(request)
      const input = companyInput.parse(request.body)
      const position = await db.transaction(async tx => {
        const item=await createPosition(tx,actor,input.name)
        const [row] = await tx.query(positionList + ' WHERE p.id=$1', [item.id])
        return row
      })
      return reply.code(201).send(position)
    } catch (error) { return sendError(reply, error) }
  })
  app.patch('/api/v1/positions/:id', async (request, reply) => {
    try {
      const actor = principal(request)
      const id = positiveId.parse((request.params as { id: string }).id)
      const input = updateInput.parse(request.body)
      return await db.transaction(async tx => {
        await editPosition(tx,actor,id,input)
        const [row] = await tx.query(positionList + ' WHERE p.id=$1', [id])
        return row
      })
    } catch (error) { return sendError(reply, error) }
  })
  const settings = [
    { path: 'companies', kind: 'company' as const, schema: seedableUnit },
    { path: 'departments', kind: 'department' as const, schema: departmentInput },
    { path: 'teams', kind: 'team' as const, schema: teamInput }
  ]
  for (const setting of settings) {
    app.post(`/api/v1/${setting.path}`, async (request, reply) => {
      try {
        const actor = principal(request)
        const item = await db.transaction(tx => createUnit(tx, actor, setting.kind, setting.schema.parse(request.body)))
        return reply.code(201).send(item)
      } catch (error) { return sendError(reply, error) }
    })
    app.get(`/api/v1/${setting.path}`, async (request, reply) => {
      try {
        principal(request)
        return await db.query(`SELECT * FROM ${tables[setting.kind]} ORDER BY id`)
      } catch (error) { return sendError(reply, error) }
    })
    app.patch(`/api/v1/${setting.path}/:id`, async (request, reply) => {
      try {
        const actor = principal(request)
        const id = positiveId.parse((request.params as { id: string }).id)
        return await db.transaction(tx => updateUnit(tx, actor, setting.kind, id, (setting.kind==='department'?updateDepartmentInput:updateInput).parse(request.body)))
      } catch (error) { return sendError(reply, error) }
    })
  }
  app.get('/api/v1/organization/tree', async (request, reply) => {
    try {
      principal(request)
      const [companies, departments, teams] = await Promise.all([
        db.query<Row>('SELECT * FROM companies ORDER BY id'),
        db.query<Row>('SELECT * FROM departments ORDER BY id'),
        db.query<Row>('SELECT * FROM teams ORDER BY id')
      ])
      return companies.map(company => ({ ...company, departments: departments
        .filter(dept => dept.company_id === company.id)
        .map(dept => ({ ...dept, teams: teams.filter(team => team.department_id === dept.id) })) }))
    } catch (error) { return sendError(reply, error) }
  })
}
