import type { SqlExecutor } from './db.js'
export type Grant = { permission: string; companyId: number; company: string }
export type ScopedGrant = Grant & { departmentId: number | null; inheritable: boolean }
export type AdminIdentity = {
  id: number
  login: string
  grants: Grant[]
  departmentGrants: ScopedGrant[]
}
export async function adminIdentity(
  tx: SqlExecutor,
  user: { id: number; login: string }
): Promise<AdminIdentity> {
  const scopes = await tx.query<ScopedGrant>(
    `SELECT p.permission,p.company_id AS "companyId",c.name AS company,
    p.department_id AS "departmentId",p.inheritable FROM admin_effective_grants p
    JOIN companies c ON c.id=p.company_id WHERE p.account_id=$1`,
    [user.id]
  )
  return {
    ...user,
    grants: scopes.filter((g) => g.departmentId === null),
    departmentGrants: scopes.filter((g) => g.departmentId !== null)
  }
}
// Authorization changes are infrequent. Re-read the acting user's rights after previous writes commit.
export async function lockGrantChanges(tx: SqlExecutor) {
  await tx.exec('LOCK TABLE admin_group_assignments IN SHARE ROW EXCLUSIVE MODE')
}
