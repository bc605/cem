import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Database } from './db.js'
import { passwordHash } from './employee-session.js'
import { adminSetupPermissions } from './admin-groups.js'
import { lockGrantChanges } from './admin-scope.js'

// Only a deployment operator with direct database access can provision the initial administrator.
export async function createFirstAdmin(
  db: Database,
  login: string,
  companyId: number,
  password: string,
  withHr: boolean,
  operator: string
) {
  const name = z.string().trim().min(1).max(120).parse(login)
  const hash = await passwordHash(password)
  const permissions = adminSetupPermissions.filter(
    (key) =>
      key.startsWith('system.') ||
      (withHr && /^(organization|people|attendance|schedule|attachments|payroll)\./.test(key))
  )
  return db.transaction(async (tx) => {
    await lockGrantChanges(tx)
    await tx.exec('LOCK TABLE admin_accounts IN SHARE ROW EXCLUSIVE MODE')
    if ((await tx.query('SELECT id FROM admin_accounts LIMIT 1')).length)
      throw Error('已有後台帳號，首次初始化已關閉')
    if (
      !(
        await tx.query("SELECT id FROM companies WHERE id=$1 AND status='active' FOR SHARE", [
          companyId
        ])
      ).length
    )
      throw Error('請指定已啟用的公司')
    const [user] = await tx.query<{ id: number }>(
      'INSERT INTO admin_accounts(company_id,login,password_hash,standing) VALUES($1,$2,$3,true) RETURNING id',
      [companyId, name, hash]
    )
    const [group] = await tx.query<{ id: number }>(
      'INSERT INTO permission_groups(code,name,created_for_company_id) VALUES($1,$2,$3) RETURNING id',
      ['GRP-' + randomUUID(), '初始後台管理者', companyId]
    )
    await tx.query('INSERT INTO group_permissions SELECT $1,unnest($2::text[])', [
      group!.id,
      permissions
    ])
    const [a] = await tx.query<{ id: number }>(
      'INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES($1,$2,$3,true) RETURNING id',
      [user!.id, group!.id, companyId]
    )
    await tx.query(
      `INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,after_summary) VALUES($1,'bootstrap','admin_account',$2,'首次初始化',$3::jsonb)`,
      [
        operator,
        String(user!.id),
        JSON.stringify({ companyId, groupId: group!.id, assignmentId: a!.id, permissions })
      ]
    )
    return user!.id
  })
}
