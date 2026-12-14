import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ApiError } from './errors.js'
import { principal, separateAdminIdentity } from './security.js'
import type { SqlExecutor } from './db.js'
declare module 'fastify' {
  interface FastifyContextConfig {
    crmScoped?: boolean
  }
}
export const idSchema = z.coerce.number().int().positive().max(2147483647)
export const paging = z.object({
  page: idSchema.default(1),
  pageSize: idSchema.max(100).default(25)
})
export const scoped = { config: { crmScoped: true } }
export function actor(req: FastifyRequest) {
  const identity = principal(req)
  if (identity.role === 'dev-admin') return null
  if (!identity.session) throw new ApiError(401, '請使用員工公司信箱登入')
  return identity.actor
}
export type FinanceActor = string | null | { id: number; login: string }
export type ResolveActor = (req: FastifyRequest) => FinanceActor
export function isAdmin(who: FinanceActor): who is { id: number; login: string } {
  return who !== null && typeof who === 'object'
}
export async function grants(tx: SqlExecutor, employee: FinanceActor, key: string) {
  if (isAdmin(employee)) return tx.query<{company_id:number; department_id:number|null}>(
    'SELECT company_id,department_id FROM admin_effective_grants WHERE account_id=$1 AND permission=$2',
    [employee.id,key]
  )
  if (employee === null) return tx.query<{company_id:number; department_id:number|null}>('SELECT id AS company_id,NULL::int AS department_id FROM companies')
  if (separateAdminIdentity() && key !== 'expense.allocate') return []
  return tx.query<{ company_id: number; department_id: number | null }>(
    'SELECT company_id, department_id FROM employee_access_grants WHERE employee_id=$1 AND permission=$2',
    [employee, key]
  )
}
export function covers(
  rows: { company_id: number; department_id: number | null }[],
  company: number,
  department: number | null
) {
  return rows.some(
    (r) => r.company_id === company && (r.department_id === null || r.department_id === department)
  )
}
