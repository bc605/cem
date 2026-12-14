import { userInfo } from 'node:os'
import { openDatabase } from './db.js'
import { reconcileLegacyGrants } from './legacy-admin-grants.js'
const [employee, account, mode = '--preview', ...rest] = process.argv.slice(2)
if (
  !employee ||
  !/^\d+$/.test(account ?? '') ||
  !['--preview', '--apply'].includes(mode) ||
  rest.length
)
  throw Error('用法：admin-grants 員工工號 後台帳號ID [--preview|--apply]')
if (!process.env.DATABASE_URL && !process.env.PGLITE_DIR)
  throw Error('請指定已完成資料庫升級的持久資料庫')
const db = await openDatabase()
try {
  console.log(
    JSON.stringify(
      await reconcileLegacyGrants(
        db,
        employee,
        Number(account),
        mode === '--apply',
        'operator:' + userInfo().username
      ),
      null,
      2
    )
  )
} finally {
  await db.close()
}
