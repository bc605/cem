import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { z } from 'zod'
import { openDatabase } from './db.js'
import { migrate } from './migrate.js'
import { permissions } from './access-policy.js'
import { passwordHash } from './employee-session.js'
import { audit } from './audit.js'
import { userInfo } from 'node:os'

// Local operations command for an operator with database access. Passwords never enter argv or audit logs.
const [operation, employeeId, file] = process.argv.slice(2)
if (!employeeId || !['password', 'disable', 'grants'].includes(operation ?? '')) {
  throw new Error(
    '用法：account password 工號（以標準輸入傳入密碼）、account disable 工號、account grants 工號 設定檔.json'
  )
}
let hash: string | undefined
if (operation === 'password') {
  if (process.stdin.isTTY) throw new Error('請以安全提示讀取密碼，再透過標準輸入傳入')
  const input = createInterface({ input: process.stdin })
  try {
    for await (const line of input) {
      hash = await passwordHash(line)
      break
    }
  } finally {
    input.close()
  }
  if (!hash) throw new Error('缺少密碼')
}
const grantList = z.array(
  z.strictObject({
    companyId: z.number().int().positive(),
    departmentId: z.number().int().positive().nullable(),
    permissions: z.array(z.enum(permissions)).min(1)
  })
)
const grants =
  operation === 'grants' ? grantList.parse(JSON.parse(await readFile(file!, 'utf8'))) : []
const db = await openDatabase()
try {
  await migrate(db)
  await db.transaction(async (tx) => {
    const [employee] = await tx.query<{ email: string }>(
      'SELECT email FROM employees WHERE id=$1 FOR UPDATE',
      [employeeId]
    )
    if (!employee) throw new Error('找不到員工')
    if (operation === 'password') {
      if (!z.email().safeParse(employee.email).success)
        throw new Error('請先在人員主檔填寫公司信箱')
      await tx.query(
        `INSERT INTO employee_credentials(employee_id,password_hash) VALUES($1,$2)
        ON CONFLICT(employee_id) DO UPDATE SET password_hash=excluded.password_hash,enabled=true,failures=0,locked_until=NULL`,
        [employeeId, hash]
      )
    } else {
      const [account] = await tx.query(
        'SELECT 1 FROM employee_credentials WHERE employee_id=$1 FOR UPDATE',
        [employeeId]
      )
      if (!account) throw new Error('請先開通員工帳號')
    }
    const before = await tx.query(
      'SELECT permission,company_id,department_id FROM employee_access_grants WHERE employee_id=$1 ORDER BY id',
      [employeeId]
    )
    if (operation === 'disable')
      await tx.query('UPDATE employee_credentials SET enabled=false WHERE employee_id=$1', [
        employeeId
      ])
    if (operation === 'grants') {
      await tx.query('DELETE FROM employee_access_grants WHERE employee_id=$1', [employeeId])
      for (const g of grants) {
        if (
          g.departmentId !== null &&
          !(
            await tx.query('SELECT 1 FROM departments WHERE id=$1 AND company_id=$2', [
              g.departmentId,
              g.companyId
            ])
          ).length
        )
          throw new Error('部門不屬於所選公司')
        for (const key of new Set(g.permissions))
          await tx.query(
            `INSERT INTO employee_access_grants(employee_id,permission,company_id,department_id)
          VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
            [employeeId, key, g.companyId, g.departmentId]
          )
      }
    } else await tx.query('DELETE FROM employee_sessions WHERE employee_id=$1', [employeeId])
    await audit(
      tx,
      { actor: 'operator:' + userInfo().username, role: 'dev-admin' },
      operation!,
      'employee_account',
      employeeId,
      operation === 'grants' ? { grants: before } : {},
      operation === 'grants' ? { grants } : {}
    )
  })
  console.log('員工帳號設定已儲存')
} finally {
  await db.close()
}
