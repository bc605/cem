import { z } from 'zod'
import type { Employee, OrganizationUnit } from '@/types/hr'

export const backendCoreEnabled = import.meta.env?.VITE_HR_BACKEND_CORE === 'true'

const masterSchema = z.object({
  id: z.number().int().positive(),
  code: z.string(),
  name: z.string()
})
const positionSchema = masterSchema.extend({
  status: z.enum(['active', 'inactive']),
  employeeCount: z.number().int().nonnegative()
})
const unitSchema = masterSchema.extend({
  status: z.enum(['active', 'inactive']),
  company_id: z.number().int().positive().optional(),
  department_id: z.number().int().positive().optional(),
  parent_department_id: z.number().int().positive().nullable().optional()
})
const units = {
  company: unitSchema,
  department: unitSchema.required({ company_id: true }),
  team: unitSchema.required({ department_id: true })
}
const employeeSchema = z.object({
  positionId: z.number().nullable().optional(),
  isTeamLeader: z.boolean().optional(),
  isDepartmentHead: z.boolean().optional(),
  nickname: z.string().optional(),
  messenger: z.string().optional(),
  nationalId: z.string().optional(),
  birthday: z.iso.date().nullable().optional(),
  id: z.string(),
  name: z.string(),
  companyId: z.number().int(),
  departmentId: z.number().int(),
  teamId: z.number().int().nullable(),
  supervisorId: z.string().nullable(),
  title: z.string(),
  phone: z.string(),
  email: z.string(),
  emergencyContactName: z.string(),
  emergencyContactPhone: z.string(),
  hireDate: z.iso.date(),
  probationEndDate: z.iso.date().nullable(),
  employmentStage: z.enum(['probation', 'regular']),
  status: z.enum(['active', 'on_leave', 'departed'])
})
type ApiUnit = z.infer<typeof unitSchema>
export type ApiPosition = z.infer<typeof positionSchema>
export type ApiEmployee = z.infer<typeof employeeSchema>

type UnitKind = 'company' | 'department' | 'team'
const paths = { company: 'companies', department: 'departments', team: 'teams' } as const

export function unitKey(kind: UnitKind, id: number | string) {
  return `${kind}:${id}`
}

export function unitNumber(key: string, expected: UnitKind): number {
  const [kind, id] = key.split(':')
  const number = Number(id)
  if (kind !== expected || !Number.isInteger(number) || number <= 0)
    throw Error(`請選擇有效的${expected === 'company' ? '公司' : '部門'}`)
  return number
}

export function apiBase(employeeSession = false) {
  if (import.meta.env?.MODE === 'employee') return '/crm-backend'
  if (import.meta.env?.PROD) return import.meta.env.VITE_API_URL.replace(/\/$/, '')
  return employeeSession && import.meta.env?.VITE_HR_AUTH_MODE !== 'employee' ? '/crm-backend' : '/hr-backend'
}

export class BackendHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function request<T>(
  schema: z.ZodType<T>,
  path: string,
  init?: RequestInit,
  base = apiBase()
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-hr-request':'1', ...init?.headers }
    })
  } catch {
    throw Error('後端尚未啟動或無法連線；未使用演示資料代替')
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body
        ? String(body.error)
        : body && typeof body==='object' && 'message' in body ? String(body.message) : `後端請求失敗（${response.status}）`
    throw new BackendHttpError(response.status, message)
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw Error(`後端回應格式不符：${path}`)
  return parsed.data
}

function mapUnit(kind: UnitKind, row: ApiUnit): OrganizationUnit {
  return {
    id: unitKey(kind, row.id),
    code: row.code,
    name: row.name,
    type: kind,
    ...(kind === 'department' ? { parentDepartmentId: row.parent_department_id ? unitKey('department',row.parent_department_id) : '' } : {}),
    parentId:
      kind === 'department'
        ? unitKey('company', row.company_id!)
        : kind === 'team'
          ? unitKey('department', row.department_id!)
          : '',
    status: row.status === 'active' ? '啟用' : '停用',
    order: row.id,
    ownerId: '',
    activeFrom: '',
    inactiveFrom: '',
    note: ''
  }
}

export function mapEmployee(row: ApiEmployee, units: OrganizationUnit[]): Employee {
  const departmentId = unitKey('department', row.departmentId)
  return {
    id: row.id,
    name: row.name,
    nickname: row.nickname,
    messenger: row.messenger,
    birthday: row.birthday,
    nationalId: row.nationalId,
    companyId: unitKey('company', row.companyId),
    departmentId,
    teamId: row.teamId ? unitKey('team', row.teamId) : '',
    supervisorId: row.supervisorId || '',
    title: row.title,
    phone: row.phone,
    email: row.email,
    emergencyContactName: row.emergencyContactName,
    emergencyContactPhone: row.emergencyContactPhone,
    emergencyContact:
      row.emergencyContactName && row.emergencyContactPhone
        ? `${row.emergencyContactName} ${row.emergencyContactPhone}`
        : '',
    hireDate: row.hireDate,
    probationEndDate: row.probationEndDate || '',
    employmentStage: row.employmentStage === 'probation' ? '試用' : '正式',
    status: row.status === 'active' ? '在職' : row.status === 'on_leave' ? '留停' : '離職',
    dept: units.find((unit) => unit.id === departmentId)?.name || '',
    from: row.hireDate,
    to: '',
    updatedAt: '',
    workMode: 'fixed',
    shift: '',
    location: '',
    method: '',
    leave: '',
    pay: '',
    eligible: [],
    salary: 0
  }
}

export const backendCore = {
  positions: () => request(positionSchema.array(), '/api/v1/positions'),
  updatePosition: (
    id: number,
    input: { name?: string; status?: ApiPosition['status']; reason: string }
  ) =>
    request(positionSchema, `/api/v1/positions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input)
    }),
  createPosition: (input: { name: string }) =>
    request(positionSchema, '/api/v1/positions', { method: 'POST', body: JSON.stringify(input) }),
  async organizations(): Promise<OrganizationUnit[]> {
    const [companies, departments, teams] = await Promise.all([
      request(units.company.array(), '/api/v1/companies'),
      request(units.department.array(), '/api/v1/departments'),
      request(units.team.array(), '/api/v1/teams')
    ])
    return [
      ...companies.map((row) => mapUnit('company', row)),
      ...departments.map((row) => mapUnit('department', row)),
      ...teams.map((row) => mapUnit('team', row))
    ]
  },
  directory: () => request(employeeSchema.array(), '/api/v1/employees?view=directory'),
  employees: () => request(employeeSchema.array(), '/api/v1/employees'),
  employee: (id: string) => request(employeeSchema, `/api/v1/employees/${encodeURIComponent(id)}`),
  async saveUnit(input: OrganizationUnit, reason: string) {
    const path = `/api/v1/${paths[input.type]}`
    const existing = Boolean(input.id)
    const parent =
      input.type === 'department'
        ? { companyId: unitNumber(input.parentId, 'company') }
        : input.type === 'team'
          ? { departmentId: unitNumber(input.parentId, 'department') }
          : {}
    return request(
      units[input.type],
      existing ? `${path}/${unitNumber(input.id, input.type)}` : path,
      {
        method: existing ? 'PATCH' : 'POST',
        body: JSON.stringify(
          { ...(existing ? { name: input.name, reason } : { name: input.name, ...parent }),
            ...(input.type==='department' && input.parentDepartmentId !== undefined ? {parentDepartmentId: input.parentDepartmentId?unitNumber(input.parentDepartmentId,'department'):null}: {}) }
        )
      }
    )
  },
  disableUnit(input: OrganizationUnit) {
    return request(
      units[input.type],
      `/api/v1/${paths[input.type]}/${unitNumber(input.id, input.type)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status: 'inactive', reason: '由組織管理頁停用' })
      }
    )
  },
  createEmployee(input: ApiEmployee) {
    return request(employeeSchema, '/api/v1/employees', {
      method: 'POST',
      body: JSON.stringify(input)
    })
  },
  updateEmployee(id: string, input: Partial<ApiEmployee> & { reason: string; effectiveDate?: string }) {
    return request(employeeSchema, `/api/v1/employees/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input)
    })
  }
}
