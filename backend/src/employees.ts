import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database, Row, SqlExecutor } from './db.js'
import { ApiError, sendError } from './errors.js'
import { audit } from './audit.js'
import { taipeiDate } from './probation.js'
import { scope } from './access-policy.js'
import { principal } from './security.js'

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value,
    '日期無效'
  )
const employeeFields = z.strictObject({
  messenger: z.string().trim().max(120).default(''),
  name: z.string().trim().min(1).max(120),
  nickname: z.string().trim().max(80).default(''),
  nationalId: z.string().trim().max(32).default(''),
  birthday: date.nullable().default(null),
  companyId: z.number().int().positive(),
  departmentId: z.number().int().positive(),
  teamId: z.number().int().positive().nullable().default(null),
  supervisorId: z.string().min(1).max(32).nullable().default(null),
  positionId: z.number().int().positive().nullable().default(null),
  isTeamLeader: z.boolean().default(false),
  isDepartmentHead: z.boolean().default(false),
  title: z.string().max(120).default(''),
  phone: z.string().max(40).default(''),
  email: z
    .union([z.email(), z.literal('')])
    .transform((email) => email.toLowerCase())
    .default(''),
  emergencyContactName: z.string().trim().max(120).default(''),
  emergencyContactPhone: z.string().trim().max(40).default(''),
  hireDate: date,
  probationEndDate: date.nullable().default(null),
  employmentStage: z.enum(['probation', 'regular']).default('probation'),
  status: z.enum(['active', 'on_leave', 'departed']).default('active'),
})
export const createSchema = employeeFields.extend({
  id: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/),
})
const updateSchema = employeeFields.partial().extend({
  effectiveDate: date.optional(),
  reason: z.string().trim().min(1).max(500),
})
type EmployeeInput = z.infer<typeof createSchema>

function dateOnly(value: unknown): string | null {
  if (value == null) return null
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)
}

function toEmployee(row: Row): EmployeeInput {
  return {
    messenger: String(row.messenger ?? ''),
    nickname: String(row.nickname ?? ''),
    nationalId: String(row.national_id ?? ''),
    birthday: dateOnly(row.birthday),
    id: String(row.id),
    name: String(row.name),
    companyId: Number(row.company_id),
    departmentId: Number(row.department_id),
    teamId: row.team_id == null ? null : Number(row.team_id),
    supervisorId: row.supervisor_id == null ? null : String(row.supervisor_id),
    positionId: row.position_id == null ? null : Number(row.position_id),
    isDepartmentHead: Boolean(row.is_department_head),
    isTeamLeader: Boolean(row.is_team_leader),
    title: String(row.title),
    phone: String(row.phone),
    email: String(row.email),
    emergencyContactName: String(row.emergency_contact_name),
    emergencyContactPhone: String(row.emergency_contact_phone),
    hireDate: dateOnly(row.hire_date)!,
    probationEndDate: dateOnly(row.probation_end_date),
    employmentStage: row.employment_stage as EmployeeInput['employmentStage'],
    status: row.status as EmployeeInput['status'],
  }
}

function validateEmployee(input: EmployeeInput) {
  if (Boolean(input.emergencyContactName) !== Boolean(input.emergencyContactPhone)) {
    throw new ApiError(422, '緊急聯絡人姓名與電話須同時填寫')
  }
  if (input.probationEndDate && input.probationEndDate < input.hireDate) {
    throw new ApiError(422, '試用轉正日不得早於到職日')
  }
  if (input.supervisorId === input.id) throw new ApiError(422, '不能指定自己為主管')
}

async function validateOrganization(tx: SqlExecutor, input: EmployeeInput) {
  const rows = await tx.query<{
    company_status: string
    department_status: string
    department_company: number
    team_status: string | null
    team_department: number | null
  }>(
    `SELECT c.status AS company_status, d.status AS department_status,
            d.company_id AS department_company, t.status AS team_status,
            t.department_id AS team_department
     FROM companies c JOIN departments d ON d.id=$2
     LEFT JOIN teams t ON t.id=$3 WHERE c.id=$1`,
    [input.companyId, input.departmentId, input.teamId]
  )
  const org = rows[0]
  if (
    !org ||
    org.company_status !== 'active' ||
    org.department_status !== 'active' ||
    org.department_company !== input.companyId ||
    (input.teamId != null &&
      (org.team_status !== 'active' || org.team_department !== input.departmentId))
  ) {
    throw new ApiError(422, '公司、部門、組別須為啟用且符合所屬階層')
  }
  if (input.supervisorId) {
    let next: string | null = input.supervisorId
    const visited = new Set<string>()
    while (next) {
      if (next === input.id || visited.has(next)) throw new ApiError(422, '主管關係不可形成循環')
      visited.add(next)
      const found: { supervisor_id: string | null }[] = await tx.query<{
        supervisor_id: string | null
      }>('SELECT supervisor_id FROM employees WHERE id=$1', [next])
      if (!found[0]) throw new ApiError(422, '直屬主管不存在')
      next = found[0].supervisor_id
    }
  }
}

async function resolvePosition(tx: SqlExecutor, input: EmployeeInput, previous?: EmployeeInput) {
  if (input.positionId != null) {
    const [position] = await tx.query('SELECT name,status FROM positions WHERE id=$1 FOR SHARE', [
      input.positionId,
    ])
    if (!position || (position.status !== 'active' && previous?.positionId !== input.positionId))
      throw new ApiError(422, '請選擇啟用中的職務')
    input.title = String(position.name)
  } else if (input.title) {
    const matches = await tx.query(
      "SELECT id,name FROM positions WHERE name=trim($1) AND status='active' FOR SHARE",
      [input.title]
    )
    if (matches.length === 1) {
      input.positionId = Number(matches[0]!.id)
      input.title = String(matches[0]!.name)
    }
  }
}

const columns = `id,company_id,department_id,team_id,supervisor_id,name,title,phone,email,
  emergency_contact_name,emergency_contact_phone,hire_date,probation_end_date,employment_stage,status,nickname,national_id,birthday,messenger,position_id,is_team_leader,is_department_head`
const placeholders = Array.from({ length: 22 }, (_, i) => `$${i + 1}`).join(',')
function values(input: EmployeeInput): unknown[] {
  return [
    input.id,
    input.companyId,
    input.departmentId,
    input.teamId,
    input.supervisorId,
    input.name,
    input.title,
    input.phone,
    input.email,
    input.emergencyContactName,
    input.emergencyContactPhone,
    input.hireDate,
    input.probationEndDate,
    input.employmentStage,
    input.status,
    input.nickname,
    input.nationalId,
    input.birthday,
    input.messenger,
    input.positionId,
    input.isTeamLeader,
    input.isDepartmentHead,
  ]
}
function summary(input: EmployeeInput): Record<string, unknown> {
  return {
    name: input.name,
    title: input.title,
    positionId: input.positionId,
    isTeamLeader: input.isTeamLeader,
    isDepartmentHead: input.isDepartmentHead,
    companyId: input.companyId,
    departmentId: input.departmentId,
    teamId: input.teamId,
    supervisorId: input.supervisorId,
    employmentStage: input.employmentStage,
    status: input.status,
  }
}

export async function updateEmployment(
  tx: SqlExecutor,
  actor: ReturnType<typeof principal>,
  id: string,
  changes: Partial<EmployeeInput>,
  reason: string,
  effectiveDate: string,
  explicitDate: boolean,
  asOf = taipeiDate(),
  nextNumber?: string,
  preview = false
) {
  const rows = await tx.query<Row>('SELECT * FROM employees WHERE id=$1 FOR UPDATE', [id])
  if (!rows[0]) throw new ApiError(404, '員工不存在')
  const before = toEmployee(rows[0])
  const merged = createSchema.parse({ ...before, ...changes })
  if (explicitDate && effectiveDate < merged.hireDate)
    throw new ApiError(422, '異動生效日不得早於到職日')
  if (changes.positionId === null) merged.title = ''
  if (
    changes.title !== undefined &&
    changes.positionId === undefined &&
    changes.title !== before.title
  )
    merged.positionId = null
  await resolvePosition(tx, merged, before)
  validateEmployee(merged)
  await validateOrganization(tx, merged)
  const number = nextNumber ?? String(rows[0].employee_no)
  const moving = merged.departmentId !== before.departmentId
  const prior = { ...summary(before), employeeNo: rows[0].employee_no }
  const after = { ...summary(merged), employeeNo: number }
  if (moving) {
    const taken = await tx.query(
      'SELECT 1 FROM employee_numbers WHERE company_id=$1 AND employee_no=$2 AND employee_id<>$3',
      [merged.companyId, number, id]
    )
    if (taken.length) throw new ApiError(409, '調入公司已有此工號')
    if (!preview)
      await tx.query(
        'INSERT INTO employee_numbers(company_id,employee_no,employee_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [merged.companyId, number, id]
      )
  }
  if (preview) return { prior, after }
  if (effectiveDate > asOf) {
    const allowed = new Set([
      'companyId',
      'departmentId',
      'teamId',
      'status',
      'employmentStage',
      'positionId',
      'supervisorId',
      'isTeamLeader',
      'isDepartmentHead',
    ])
    if (Object.keys(changes).some((key) => !allowed.has(key)))
      throw new ApiError(422, '僅任職欄位可預約異動')
    await tx.query(
      `INSERT INTO pending_employment_changes(employee_id,effective_date,patch,actor,reason,before_summary,after_summary,next_number)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        id,
        effectiveDate,
        JSON.stringify(changes),
        actor.actor,
        reason,
        JSON.stringify(prior),
        JSON.stringify(after),
        nextNumber ?? null,
      ]
    )
    await tx.query('UPDATE employees SET version=version+1 WHERE id=$1', [id])
    return rows[0]
  }
  if (explicitDate && effectiveDate < asOf) {
    const later = await tx.query(
      `SELECT 1 FROM audit_events ev WHERE entity_type='employee' AND entity_id=$1
      AND coalesce(effective_date,(occurred_at AT TIME ZONE 'Asia/Taipei')::date)>$2
      AND EXISTS(SELECT 1 FROM unnest($3::text[]) k WHERE before_summary->k IS DISTINCT FROM after_summary->k) LIMIT 1`,
      [id, effectiveDate, Object.keys(changes)]
    )
    if (later.length) throw new ApiError(409, '相同欄位已有較晚生效的異動，請先核對歷史紀錄')
  }
  if (moving) {
    const [open] = await tx.query(
      'SELECT from_date::text AS start FROM employment_terms WHERE employee_id=$1 AND until_exclusive IS NULL FOR UPDATE',
      [id]
    )
    if (open && String(open.start) >= effectiveDate)
      throw new ApiError(409, '異動日期須晚於前次任職日')
    if (open)
      await tx.query(
        'UPDATE employment_terms SET until_exclusive=$2 WHERE employee_id=$1 AND until_exclusive IS NULL',
        [id, effectiveDate]
      )
    await tx.query(
      'INSERT INTO employment_terms(employee_id,company_id,department_id,employee_no,from_date,source_event) VALUES($1,$2,$3,$4,$5,$6)',
      [id, merged.companyId, merged.departmentId, number, effectiveDate, 'move:' + effectiveDate]
    )
  }
  const updated = await tx.query<Row>(
    `UPDATE employees SET company_id=$2,department_id=$3,team_id=$4,supervisor_id=$5,
     name=$6,title=$7,phone=$8,email=$9,emergency_contact_name=$10,
     emergency_contact_phone=$11,hire_date=$12,probation_end_date=$13,
     employment_stage=$14,status=$15,nickname=$16,national_id=$17,birthday=$18,messenger=$19,position_id=$20,is_team_leader=$21,is_department_head=$22,employee_no=$23 WHERE id=$1 RETURNING *`,
    [...values(merged), number]
  )
  await audit(tx, actor, 'update', 'employee', id, prior, after, reason, effectiveDate)
  return updated[0]!
}

export async function applyDueEmployment(db: Database, asOf = taipeiDate()) {
  const pending = await db.query<{ id: number }>(
    "SELECT id FROM pending_employment_changes WHERE effective_date<=$1 AND error='' ORDER BY effective_date,id",
    [asOf]
  )
  for (const { id } of pending) {
    try {
      await db.transaction(async (tx) => {
        const [event] = await tx.query<{
          employee_id: string
          effective: string
          actor: string
          reason: string
          next_number?: string
          patch: Partial<EmployeeInput>
        }>(
          "SELECT *,effective_date::text AS effective FROM pending_employment_changes WHERE id=$1 AND error='' FOR UPDATE",
          [id]
        )
        if (!event) return
        await updateEmployment(
          tx,
          { actor: event.actor, role: 'dev-admin' },
          event.employee_id,
          event.patch,
          event.reason,
          event.effective,
          true,
          asOf,
          event.next_number
        )
        await tx.query('DELETE FROM pending_employment_changes WHERE id=$1', [id])
      })
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      await db.query("UPDATE pending_employment_changes SET error=$2 WHERE id=$1 AND error=''", [
        id,
        e.message,
      ])
    }
  }
}

export async function createEmployeeProfile(
  tx: SqlExecutor,
  actor: ReturnType<typeof principal>,
  input: EmployeeInput,
  employeeNo = input.id
) {
  validateEmployee(input)
  await validateOrganization(tx, input)
  await resolvePosition(tx, input)
  const [row] = await tx.query<Row>(
    `INSERT INTO employees (${columns}) VALUES (${placeholders}) RETURNING *`,
    values(input)
  )
  await audit(
    tx,
    actor,
    'create',
    'employee',
    input.id,
    {},
    { ...summary(input), employeeNo },
    '',
    input.hireDate
  )
  return row!
}

export function registerEmployees(app: FastifyInstance, db: Database) {
  app.post('/api/v1/employees', async (request, reply) => {
    try {
      const actor = principal(request)
      const input = createSchema.parse(request.body)
      const item = await db.transaction((tx) => createEmployeeProfile(tx, actor, input))
      return reply.code(201).send(toEmployee(item))
    } catch (error) {
      return sendError(reply, error)
    }
  })

  app.get('/api/v1/employees', async (request, reply) => {
    try {
      principal(request)
      const filter = z
        .strictObject({
          view: z.literal('directory').optional(),
          companyId: z.coerce.number().int().positive().optional(),
          departmentId: z.coerce.number().int().positive().optional(),
        })
        .parse(request.query)
      const where = [
        filter.companyId != null ? 'company_id=$1' : '',
        filter.departmentId != null ? `department_id=$${filter.companyId != null ? 2 : 1}` : '',
      ]
        .filter(Boolean)
        .join(' AND ')
      const args: unknown[] = [filter.companyId, filter.departmentId].filter(
        (value) => value != null
      )
      args.push(scope(request, 'people.view'))
      const rows = await db.query<Row>(
        `SELECT * FROM employees WHERE ($${args.length}::text[] IS NULL OR id=ANY($${args.length})) ${where ? 'AND ' + where : ''} ORDER BY id`,
        args
      )
      return rows.map((row) => {
        const { nationalId, birthday, ...person } = toEmployee(row)
        if (filter.view === 'directory')
          return {
            ...person,
            birthday,
            nationalId: nationalId ? '••••' + nationalId.slice(-4) : '',
          }
        return person
      })
    } catch (error) {
      return sendError(reply, error)
    }
  })

  app.get('/api/v1/employees/:id', async (request, reply) => {
    try {
      principal(request)
      const id = (request.params as { id: string }).id
      const rows = await db.query<Row>('SELECT * FROM employees WHERE id=$1', [id])
      if (!rows[0]) throw new ApiError(404, '員工不存在')
      return toEmployee(rows[0])
    } catch (error) {
      return sendError(reply, error)
    }
  })

  app.patch('/api/v1/employees/:id', async (request, reply) => {
    try {
      const actor = principal(request)
      const id = (request.params as { id: string }).id
      const patch = updateSchema.parse(request.body)
      // Zod defaults on a partial schema can materialize omitted fields; PATCH must apply only supplied keys.
      const supplied = request.body as Record<string, unknown>
      const {
        reason,
        effectiveDate = taipeiDate(),
        ...changes
      } = Object.fromEntries(
        Object.entries(patch).filter(([key]) => key === 'reason' || Object.hasOwn(supplied, key))
      ) as typeof patch
      if (!Object.keys(changes).length) throw new ApiError(422, '至少修改一個欄位')
      const item = await db.transaction(async (tx) => {
        return updateEmployment(
          tx,
          actor,
          id,
          changes,
          reason,
          effectiveDate,
          Object.hasOwn(supplied, 'effectiveDate')
        )
      })
      return toEmployee(item)
    } catch (error) {
      return sendError(reply, error)
    }
  })
}
