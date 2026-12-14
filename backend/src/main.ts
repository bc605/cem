import {deliverOfficeNotices} from './office-operations.js'
import { scheduleRenewals } from './service-assets.js'
import { taipeiDate } from './probation.js'
import { scheduledPayroll } from './payroll.js'
import { openDatabase } from './db.js'
import { migrate } from './migrate.js'
import { buildApp } from './app.js'
import { applyDueEmployment } from './employees.js'
import { confirmProbations } from './probation.js'

import { refreshCalendars } from './official-holidays.js'

const environment = process.env.APP_ENV ?? 'development'
if (!['development','production'].includes(environment)) throw new Error('Unsupported APP_ENV')
if (environment === 'production' && !process.env.DATABASE_URL) throw new Error('Set DATABASE_URL for production')
if (environment === 'development' && !['employee','admin'].includes(process.env.AUTH_MODE ?? '') && (process.env.DEV_API_TOKEN ?? '').length < 24) {
  throw new Error('Set DEV_API_TOKEN (at least 24 characters) before starting')
}
const db = await openDatabase()
await migrate(db)
const app = buildApp(db)
await applyDueEmployment(db)
await confirmProbations(db)
const probationTimer=setInterval(() => {
  void confirmProbations(db).catch(error => app.log.error({ err: error }, '試用轉正排程失敗'))
}, 60 * 60 * 1000).unref()
const employmentTimer = setInterval(() => { void applyDueEmployment(db).catch(error => app.log.error({err:error}, '任職異動套用失敗')) }, 60_000).unref()
let payrollBusy=false
async function monthlyRun() {
  if(payrollBusy)return
  payrollBusy=true
  try {await scheduledPayroll(db)} catch(err){app.log.error({err},'上月薪資試算失敗，將自動重試')}
  finally {payrollBusy=false}
}
const renewals=()=>Promise.all([scheduleRenewals(db,taipeiDate()),deliverOfficeNotices(db)]).catch(err=>app.log.error({err},'續約提醒將自動重試'))
await renewals()
const renewalTimer=setInterval(()=>void renewals(),60_000).unref()
app.addHook('onClose',async()=>{clearInterval(renewalTimer)})
await monthlyRun()
const payrollTimer=setInterval(()=>void monthlyRun(),60_000)
payrollTimer.unref()
app.addHook('onClose',async()=>{clearInterval(payrollTimer)})
const refreshHolidays = () => refreshCalendars(db).catch(error => app.log.warn({err:error}, '官方日曆更新失敗，保留上次公告'))
void refreshHolidays()
const calendarTimer = setInterval(() => void refreshHolidays(),24*60*60*1000)
calendarTimer.unref()
app.addHook('onClose', async () => {clearInterval(calendarTimer);clearInterval(employmentTimer);clearInterval(probationTimer)})
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 5187) })

for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal,()=>void app.close())
