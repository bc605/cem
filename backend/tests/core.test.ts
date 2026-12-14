import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { applyDueEmployment } from '../src/employees.js'
import { buildApp } from '../src/app.js'
import { confirmProbations, taipeiDate } from '../src/probation.js'

process.env.APP_ENV = 'test'
process.env.DEV_API_TOKEN = 'local-test-key-at-least-24-characters'
delete process.env.PGLITE_DIR
delete process.env.DATABASE_URL

const db = await openDatabase()
const app = buildApp(db)
const headers = { authorization: `Bearer ${process.env.DEV_API_TOKEN}` }

before(async () => {
  await migrate(db)
  await app.ready()
})
after(async () => { await app.close() })

async function api(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  return await app.inject({
    method,
    url,
    headers: { ...headers, 'content-type': 'application/json' },
    payload: payload === undefined ? undefined : JSON.stringify(payload)
  })
}

test('health is public, business data requires a token and production auth fails closed', async () => {
  assert.equal((await app.inject('/health')).statusCode, 200)
  assert.equal((await app.inject('/api/v1/companies')).statusCode, 401)
  process.env.APP_ENV = 'production'
  assert.equal((await api('GET', '/api/v1/companies')).statusCode, 401)
  process.env.APP_ENV = 'test'
})

test('company → department → optional team → employee and audit flow', async () => {
  const company = await api('POST', '/api/v1/companies', { name: '和光數位' })
  assert.equal(company.statusCode, 201, company.body)
  assert.match(company.json().code, /^[A-Z]{4}_[0-9]{4}$/)
  const companyId = company.json().id as number
  const department = await api('POST', '/api/v1/departments', {
    name: '營運部', companyId
  })
  assert.equal(department.statusCode, 201, department.body)
  assert.match(department.json().code, /^[A-Z]{4}_[0-9]{4}$/)
  const departmentId = department.json().id as number
  const team = await api('POST', '/api/v1/teams', {
    name: '客服組', departmentId
  })
  assert.equal(team.statusCode, 201, team.body)
  assert.match(team.json().code, /^[A-Z]{4}_[0-9]{4}$/)
  const position = await api('POST', '/api/v1/positions', { name: '客服專員' })
  assert.equal(position.statusCode, 201, position.body)
  assert.match(position.json().code, /^[A-Z]{4}_[0-9]{4}$/)
  assert.deepEqual((await api('GET', '/api/v1/positions')).json(), [position.json()])
  const teamId = team.json().id as number
  const employee = await api('POST', '/api/v1/employees', {
    id: 'A0001', name: '王小明', companyId, departmentId, hireDate: '2026-10-01',
    probationEndDate: '2026-12-31'
  })
  assert.equal(employee.statusCode, 201, employee.body)
  assert.equal(employee.json().teamId, null)
  assert.equal((await api('GET', '/api/v1/organization/tree')).json()[0].departments[0].teams[0].id, teamId)
  assert.equal((await api('GET', '/api/v1/employees?companyId=' + companyId)).json().length, 1)
  assert.equal((await api('GET', '/api/v1/employees/A0001')).json().name, '王小明')
  assert.equal((await api('POST', '/api/v1/employees', {
    id: 'A0001', name: '重複', companyId, departmentId, hireDate: '2026-10-01'
  })).statusCode, 409)
  assert.equal((await api('PATCH', `/api/v1/departments/${departmentId}`, {
    status: 'inactive', reason: '調整組織'
  })).statusCode, 409)
  const changed = await api('PATCH', '/api/v1/employees/A0001', {
    teamId, emergencyContactName: '王媽媽', emergencyContactPhone: '0912000000',
    reason: '更新員工資料'
  })
  assert.equal(changed.statusCode, 200, changed.body)
  assert.equal(changed.json().teamId, teamId)
  assert.equal(changed.json().probationEndDate, '2026-12-31')
  assert.equal((await api('GET', '/api/v1/audit-events')).json().length, 6)
  assert.equal((await api('GET', '/api/v1/audit-events')).json()[0].reason, '更新員工資料')
  await migrate(db)
})

test('invalid hierarchy, emergency pair, dates and supervisor cycles are rejected', async () => {
  const other = await api('POST', '/api/v1/companies', { name: '另一公司' })
  const otherId = other.json().id as number
  const departments = (await api('GET', '/api/v1/departments')).json()
  const departmentId = departments[0].id as number
  assert.equal((await api('POST', '/api/v1/employees', {
    id: 'A0002', name: '錯誤歸屬', companyId: otherId, departmentId, hireDate: '2026-10-01'
  })).statusCode, 422)
  const companyId = departments[0].company_id as number
  assert.equal((await api('POST', '/api/v1/employees', {
    id: 'A0002', name: '缺電話', companyId, departmentId,
    emergencyContactName: '家人', hireDate: '2026-10-01'
  })).statusCode, 422)
  assert.equal((await api('POST', '/api/v1/employees', {
    id: 'A0002', name: '日期錯誤', companyId, departmentId,
    hireDate: '2026-10-01', probationEndDate: '2026-09-30'
  })).statusCode, 422)
  assert.equal((await api('POST', '/api/v1/employees', {
    id: 'A0002', name: '陳小芳', companyId, departmentId,
    hireDate: '2026-10-01', supervisorId: 'A0001'
  })).statusCode, 201)
  assert.equal((await api('PATCH', '/api/v1/employees/A0001', {
    supervisorId: 'A0002', reason: '錯誤主管設定'
  })).statusCode, 422)
})

test('部門上層可保存，循環及啟用下層擋下錯誤修改', async () => {
  const company=(await api('POST','/api/v1/companies',{name:'階層測試'})).json().id
  const parent=(await api('POST','/api/v1/departments',{name:'工程',companyId:company})).json().id
  const child=await api('POST','/api/v1/departments',{name:'測試',companyId:company,parentDepartmentId:parent})
  assert.equal(child.statusCode,201,child.body)
  assert.equal(child.json().parent_department_id,parent)
  assert.equal((await api('PATCH','/api/v1/departments/'+parent,{parentDepartmentId:child.json().id,reason:'循環測試'})).statusCode,422)
  assert.equal((await api('PATCH','/api/v1/departments/'+parent,{status:'inactive',reason:'下層啟用中'})).statusCode,409)
  assert.equal((await api('PATCH','/api/v1/departments/'+child.json().id,{parentDepartmentId:null,reason:'調整上層'})).json().parent_department_id,null)
})

test('probation confirmation is date-based, audited and idempotent', async () => {
  assert.equal(taipeiDate(new Date('2026-10-03T17:00:00Z')), '2026-10-04')
  const before = await db.query('SELECT id, status, employment_stage, probation_end_date FROM employees WHERE id=$1', ['A0001'])
  assert.equal(before.length, 1, JSON.stringify(before))
  assert.equal(before[0]?.status, 'active', JSON.stringify(before))
  assert.equal(before[0]?.employment_stage, 'probation', JSON.stringify(before))
  assert.equal(new Date(String(before[0]?.probation_end_date)).toISOString().slice(0, 10), '2026-12-31', JSON.stringify(before))
  assert.equal(await confirmProbations(db, '2026-12-30'), 0)
  assert.equal(await confirmProbations(db, '2026-12-31'), 1)
  assert.equal((await api('GET', '/api/v1/employees/A0001')).json().employmentStage, 'regular')
  assert.equal(await confirmProbations(db, '2027-01-01'), 0)
  const events = (await api('GET', '/api/v1/audit-events')).json()
  assert.equal(events.filter((event: { action: string }) => event.action === 'auto-confirm').length, 1)
})

test('職務改名保留人數、主管旗標獨立保存，停用的上層擋下重新啟用', async () => {
  const c = (await api('POST','/api/v1/companies',{name:'測試分公司'})).json()
  const d = (await api('POST','/api/v1/departments',{companyId:c.id,name:'測試部門'})).json()
  const job = (await api('POST','/api/v1/positions',{name:'業務專員'})).json()
  const e = await api('POST','/api/v1/employees',{id:'R0003',name:'測試', hireDate:'2020-01-01',
    companyId:c.id,departmentId:d.id,positionId:job.id,isTeamLeader:true,isDepartmentHead:true})
  assert.equal(e.statusCode,201,e.body)
  const renamed=await api('PATCH','/api/v1/positions/'+job.id,{name:'業務主任',reason:'改名'})
  assert.equal(renamed.json().employeeCount,1)
  const current=(await api('GET','/api/v1/employees/R0003')).json()
  assert.equal(current.title,'業務主任')
  assert.equal(current.isTeamLeader,true)
  assert.equal(current.isDepartmentHead,true)
  await api('PATCH','/api/v1/employees/R0003',{status:'departed',isTeamLeader:false,reason:'離職'})
  assert.equal((await api('GET','/api/v1/employees/R0003')).json().isDepartmentHead,true)
  const patch = {status:'inactive',reason:'測試'}
  assert.equal((await api('PATCH','/api/v1/departments/'+d.id,patch)).statusCode,200)
  assert.equal((await api('PATCH','/api/v1/companies/'+c.id,patch)).statusCode,200)
  assert.equal((await api('PATCH','/api/v1/departments/'+d.id,{...patch,status:'active'})).statusCode,422)
  assert.equal((await api('POST','/api/v1/teams',{departmentId:d.id,name:'無效下層'})).statusCode,422)
  const history=(await api('GET','/api/v1/attendance/employment-history?employeeId=R0003')).json()
  assert.equal(history[0].reason,'離職')
  assert.ok((await api('GET','/api/v1/attendance/employment-history')).json().some((r:{id:number})=>r.id===history[0].id))
})

test('預約生效前保留原職務狀態，到期只套用一次並共用異動紀錄', async()=>{
  const body={status:'on_leave',effectiveDate:'2090-01-02',reason:'預約留停'}
  const path='/api/v1/employees/A0002'
  assert.equal((await api('PATCH',path,body)).statusCode,200)
  assert.equal((await api('GET',path)).json().status,'active')
  const recent=()=>api('GET','/api/v1/attendance/employment-history?employeeId=A0002')
  assert.equal((await recent()).json()[0].action,'scheduled')
  await applyDueEmployment(db,'2090-01-02')
  await applyDueEmployment(db,'2090-01-02')
  assert.equal((await api('GET',path)).json().status,'on_leave')
  assert.equal((await recent()).json().filter((r:{reason:string})=>r.reason===body.reason).length,1)
})
