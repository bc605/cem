import { shallowRef } from 'vue'
import { z } from 'zod'
import { apiBase, request } from './hr/backend-core'

export { adminMode } from '@/config/admin-mode'
const identity = z.object({
  id: z.number(),
  login: z.string(),
  grants: z.array(z.object({ permission: z.string(), companyId: z.number(), company: z.string() })),
  departmentGrants: z.array(
    z.object({
      permission: z.string(),
      companyId: z.number(),
      company: z.string().optional(),
      departmentId: z.number(),
      inheritable: z.boolean(),
    })
  ),
})
export const admin = shallowRef<z.infer<typeof identity>>()
// Numeric store keys are normalized here. Employee numbers and opaque identifiers stay strings.
function normalize(value: unknown, key = '', employee = false): unknown {
  if (Array.isArray(value)) return value.map((x) => normalize(x, '', employee))
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v, k, employee)]))
  return !(employee && key === 'id') &&
    /^(id|teamId|positionId|dutyId|annualId|companyId|departmentId|groupId|parentId|accountId)$/.test(
      key
    ) &&
    typeof value === 'string' &&
    /^-?\d{1,10}$/.test(value)
    ? Number(value)
    : value
}
export function adminCall<T>(
  schema: z.ZodType<T>,
  path: string,
  data?: unknown,
  method: 'POST' | 'PATCH' | 'PUT' = 'POST',
  key?: string
) {
  const staff = /^hr\/employees(?:\/[^/?]+(?:\/credentials\/[^/?]+)?)?(?:\?|$)/.test(path)
  const profile =
    /^hr\/employees\/[^/?]+\/(attendance|compensation|attachments|slips)(?:\/|\?|$)/.test(path)
  const v2 =
    profile ||
    staff ||
    path.startsWith('hr/employment-changes') ||
    /^(session|users|permissions|permission-groups|audit-events|options|workspace|hr\/(organization|companies|departments|teams|positions)|finance\/(register|cashbook))(\/|\?|$)/.test(
      path
    )
  const options: RequestInit | undefined =
    data === undefined
      ? undefined
      : {
          method,
          headers: key || v2 ? { 'Idempotency-Key': key ?? crypto.randomUUID() } : {},
          body: JSON.stringify(data),
        }
  const base = import.meta.env.DEV ? '/crm-backend' : apiBase()
  if (v2)
    return request(
      z.object({ data: z.unknown(), requestId: z.string() }),
      '/api/v2/admin/' + path,
      options,
      base
    ).then((res) =>
      schema.parse(path.startsWith('options/employees') ? res.data : normalize(res.data, '', staff))
    )
  return request(schema, '/api/v1/admin/' + path, options, base)
}
export async function refreshAdmin() {
  try {
    admin.value = await adminCall(identity, 'session')
  } catch (e) {
    admin.value = undefined
    throw e
  }
}
export const adminMay = (permission: string): boolean =>
  permission === 'workspace'
    ? !!admin.value
    : permission === 'subjects.view' && adminMay('books.view')
      ? true
      : permission === 'cash.view' && adminMay('reports.view')
        ? true
        : ['customers.view', 'projects.view'].includes(permission) && adminMay('master.view')
          ? true
          : permission === 'hr.overview'
            ? ['people.view', 'attendance.view', 'payroll.view'].some(adminMay)
            : permission === 'finance.overview'
              ? ['expense.view', 'bank.view'].some(adminMay)
              : !!admin.value?.grants.some((g) => g.permission === permission) ||
                (!permission.startsWith('system.') &&
                  !['books.view', 'subjects.view'].includes(permission) &&
                  !!admin.value?.departmentGrants.some((g) => g.permission === permission))
export function adminScope(permission: string, company: number, department: number | null = null) {
  return (
    !!admin.value?.grants.some((g) => g.permission === permission && g.companyId === company) ||
    !!admin.value?.departmentGrants.some(
      (g) => g.permission === permission && g.companyId === company && g.departmentId === department
    )
  )
}
export async function logoutAdmin() {
  await adminCall(z.object({ ok: z.boolean() }), 'session/logout', {})
  admin.value = undefined
}

export async function uploadEmployeeFile(employeeId:string,file:File){
 const form=new FormData()
 form.set('purpose','employee')
 form.set('parentId',employeeId)
 form.set('file',file)
 const response=await fetch((import.meta.env.DEV?'/crm-backend':apiBase())+'/api/v2/admin/files',{method:'POST',body:form,headers:{'x-hr-request':'1','Idempotency-Key':crypto.randomUUID()}})
 const json=await response.json()
 if(!response.ok)throw Error(json.message||'上傳失敗')
 return z.string().parse(json.data.fileId)
}
