import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { passwordHash } from '../src/employee-session.js'
import { newDutyOptions } from '../src/duty-options.js'
import { taipeiDate } from '../src/probation.js'

test('補卡重送不新增，待審不佔額度，審核另核對上限及本人身分', async () => {
  process.env.APP_ENV = 'test'
  process.env.AUTH_MODE = 'admin'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase(), app = buildApp(db)
  try {
    await migrate(db)
    const password = 'fixture-correction-only-24'
    const hash = await passwordHash(password)
    await db.exec(`INSERT INTO companies(id,code,name) VALUES(671,'TEST','補卡驗收');
      INSERT INTO departments(id,company_id,code,name) VALUES(671,671,'HR','測試部門');
      INSERT INTO employees(id,company_id,department_id,name,email,hire_date) VALUES
        ('FIX-1',671,671,'測試員工','fix@example.test','2020-01-01');
      INSERT INTO permission_groups(id,code,name) VALUES(671,'REVIEW','補卡審核');
      INSERT INTO group_permissions VALUES (671,'attendance.view'),(671,'correction.review');`)
    await db.query('INSERT INTO employee_credentials(employee_id,password_hash) VALUES($1,$2)', ['FIX-1',hash])
    await db.query(`INSERT INTO admin_accounts(id,company_id,login,password_hash,employee_id)
      VALUES (671,671,'reviewer@example.test',$1,NULL),(672,671,'linked',$1,'FIX-1')`, [hash])
    await db.exec('INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES (671,671,671,true),(672,671,671,true)')
    const today = taipeiDate(), month = new Date(Date.parse(today))
    month.setUTCDate(0)
    const ym = month.toISOString().slice(0,7)
    const days=[ym+'-03',ym+'-04']
    const options = newDutyOptions()
    await db.query(`INSERT INTO attendance_settings(id,code,kind,name,starts,status,config)
      VALUES (671,'DUTY','duty','日班','2020-01-01','published',$1)`, [JSON.stringify({
      kind:'duty', mode:'fixed', start:'09:00',end:'18:00',breakStart:'12:00',breakMinutes:60,
      week:['regularOff','work','work','work','work','work','rest'],
      dates:days.map(date=>({date,type:'work'})),points:[],leaves:[],
      options:{...options,correction:{...options.correction,enabled:true,monthlyLimit:1,withinDays:90,cutoffDay:31}},
    })])
    await db.exec("INSERT INTO attendance_assignments(employee_id,duty_id,starts) VALUES ('FIX-1',671,'2020-01-01')")
    const post = (url:string,payload:Record<string,unknown>,cookie?:string) => app.inject({
      method:'POST',url,payload,
      headers:{'x-hr-request':'1', ...(cookie ? {cookie} : {})},
    })
    async function login(path:string, id:Record<string,string>){
      const res=await post(path,{...id,password})
      assert.equal(res.statusCode,200,res.body)
      return String(res.headers['set-cookie']).split(';')[0]!
    }
    const employee = await login('/api/v1/session/login',{email:'fix@example.test'})
    const reviewer = await login('/api/v2/admin/session/login',{login:'reviewer@example.test'})
    const linked = await login('/api/v2/admin/session/login',{login:'linked'})
    assert.equal((await post('/api/v2/admin/session/login',{login:'fix@example.test',password})).statusCode,401)
    assert.equal((await post('/api/v1/session/login',{email:'reviewer@example.test',password})).statusCode,401)
    assert.equal((await app.inject({url:'/api/v2/admin/session',headers:{cookie:employee}})).statusCode,401)
    assert.equal((await app.inject({url:'/api/v1/session',headers:{cookie:reviewer}})).statusCode,401)
    assert.equal((await app.inject({url:'/api/v2/admin/options/employees?companyId=671',headers:{cookie:reviewer}})).statusCode,404)
    const submit = async (date:string) => {
      const res=await post('/api/v1/employee-portal/corrections',{date,action:'in',time:'09:00',reason:'驗收補卡'},employee)
      assert.equal(res.statusCode,200,res.body)
      assert.equal(res.json().status,'pending')
      return Number(res.json().id)
    }
    const first=await submit(days[0]!), second=await submit(days[1]!)
    assert.equal(await submit(days[0]!),first)
    assert.equal((await db.query('SELECT id FROM employee_punch_requests')).length,2)
    const decide=(id:number,cookie:string)=>post('/api/v1/admin/hr/records/clock/'+id+'/decision',{action:'approve',reason:'查核打卡紀錄'},cookie)
    assert.equal((await decide(first,linked)).statusCode,403)
    const result=await Promise.all([decide(first,reviewer),decide(second,reviewer)])
    assert.deepEqual(result.map(r=>r.statusCode).sort(),[200,409],result.map(r=>r.body).join('\n'))
    const remaining=result[0]!.statusCode===409?first:second
    assert.equal((await db.query('SELECT id FROM attendance_punches')).length,1)
    await db.exec("INSERT INTO group_permissions VALUES (671,'correction.exception')")
    const exception=await decide(remaining,reviewer)
    assert.equal(exception.statusCode,200,exception.body)
    assert.equal((await db.query('SELECT id FROM attendance_punches')).length,2)
    assert.equal((await db.query("SELECT id FROM audit_events WHERE entity_type='punch_request' AND after_summary->>'quotaException'='true'")).length,1)
  } finally {
    await app.close()
    delete process.env.AUTH_MODE
  }
})
