import { z } from 'zod'
import { adminMode, adminCall } from './admin'
import { formalIdentity } from './hr/session'
import { apiBase, request } from './hr/backend-core'

const named = z.object({ id: z.number(), name: z.string() })
const department = named.extend({ company_id: z.number() })
export const optionsSchema = z.object({
  me: z.object({ company_id: z.number(), department_id: z.number(), name: z.string() }),
  reviewCompanies: z.array(named),
  reviewDepartments: z.array(department),
  masterCompanies: z.array(named),
  manageableCompanies: z.array(named).default([]),
  manageableDepartments: z.array(department).default([]),
  customerChoices: z.array(named.extend({company_id:z.number()})).default([]),
  allocationDepartments: z.array(department),
  companies: z.array(named),
  departments: z.array(department),
  projects: z.array(named.extend({ department_id: z.number(),billing_name:z.string().nullable().optional() }))
})
export const allocation = z.object({
  departmentId: z.number(),
  projectId: z.number().nullable(),
  amount: z.string(),
  departmentName: z.string().optional(),
  projectName: z.string().optional()
})
export const expenseLine = z.object({
  category: z.string(),
  summary: z.string(),
  amount: z.string(),
  allocations: z.array(allocation)
})
export const claimForm = z.object({
  expenseDate: z.string(),
  payee: z.string(),
  paymentType: z.enum(['advance', 'company']),
  currency: z.string(),
  lines: z.array(expenseLine),
  evidenceIds: z.array(z.number())
})
export type ClaimForm = z.infer<typeof claimForm>
export const result = z.object({ id: z.number(), version: z.number(), status: z.string() })
export const detail = result.extend({
  company_id:z.number(), department_id:z.number(),postingStatus:z.string(),settlementStatus:z.string(),outstanding:z.string().optional(),
  canPost:z.boolean(),canPay:z.boolean(),employee_id: z.string(),
  content: claimForm,
  evidence: z.array(named),
  canReadEvidence: z.boolean().default(false),
  canApprove: z.boolean(),
  canReturn: z.boolean(),
  history: z.array(
    z.object({
      version: z.number(),
      action: z.string(),
      actor: z.string(),
      reason: z.string(),
      status: z.string(),
      occurred_at: z.string(),
      snapshot: claimForm
    })
  )
})
export const listRow = result.extend({
  postingStatus:z.string(), settlementStatus:z.string(),
  name: z.string(),
  date: z.string(),
  currency: z.string(),
  amount: z.string()
})
export const master = named.extend({
  company_id: z.number(),
  version: z.number(),
  active: z.boolean(),
  notes: z.string(),
  customer_name: z.string().nullable().optional(),
  department_id: z.number().optional(),
  customer_id: z.number().nullable().optional(),
  billing_name: z.string().optional(),
  contact: z.string().optional(),
  contact_info: z.string().optional(),
  customer_type: z.string().optional()
})
export const pageOf = <S extends z.ZodType>(schema: S) =>
  z.object({ items: z.array(schema), page: z.number(), pageSize: z.number(), total: z.number() })
export function call<T>(
  schema: z.ZodType<T>,
  path: string,
  method = 'GET',
  body?: unknown,
  key?: string
): Promise<T> {
  if (adminMode) return adminCall(schema,path,body,method === 'PATCH' ? 'PATCH' : 'POST', key)
  return request(schema, '/api/v1/' + path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: key ? { 'Idempotency-Key': key } : {}
  }, apiBase(formalIdentity))
}
export const statusNames: Record<string, string> = {
  draft: '草稿',
  submitted: '待審核',
  returned: '待補件',
  approved: '核准待過帳',
  withdrawn: '已撤回'
}
export function claimStatus(r:{status:string;postingStatus:string;settlementStatus:string}){
  if(r.status!=='approved'||r.postingStatus!=='posted')return statusNames[r.status]
  return r.settlementStatus==='settled'?'已結清':r.settlementStatus==='partial'?'部分付款':'已過帳待付'
}
export const actionNames: Record<string, string> = {
  create: '建立草稿',
  edit: '儲存修改',
  upload: '上傳憑證',
  submit: '送審',
  withdraw: '撤回',
  approve: '核准',
  return: '退回補件'
}
export function evidenceUrl(claim: number, file: number) {
  const base = adminMode && import.meta.env.DEV ? '/crm-backend' : apiBase(formalIdentity)
  return base + (adminMode ? '/api/v1/admin' : '/api/v1') + '/expense-claims/' + claim + '/evidence/' + file
}
export function taipeiDate() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
}
