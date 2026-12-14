import { createInterface } from 'node:readline/promises'
import { userInfo } from 'node:os'
import { openDatabase } from './db.js'
import { createFirstAdmin } from './first-admin.js'
const [company, login, option, ...rest] = process.argv.slice(2)
if (!/^\d+$/.test(company ?? '') || !login || (option && option !== '--with-hr') || rest.length)
  throw Error('用法：bootstrap-admin 公司ID 後台帳號 [--with-hr]。密碼從標準輸入讀取。')
if (process.stdin.isTTY) throw Error('請以隱藏輸入方式取得密碼，再由標準輸入傳入')
if (!process.env.DATABASE_URL && !process.env.PGLITE_DIR)
  throw Error('請指定已完成資料庫升級的持久資料庫')
const reader = createInterface({ input: process.stdin })
let password = ''
try {
  for await (const line of reader) {
    password = line
    break
  }
} finally {
  reader.close()
}
const db = await openDatabase()
try {
  const id = await createFirstAdmin(
    db,
    login,
    Number(company),
    password,
    option === '--with-hr',
    'operator:' + userInfo().username
  )
  console.log('已建立初始後台帳號 ID ' + id)
} finally {
  await db.close()
}
