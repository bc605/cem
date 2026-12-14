import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { openDatabase } from '../src/db.js'
import { buildApp } from '../src/app.js'
import { migrate } from '../src/migrate.js'
import { createFirstAdmin } from '../src/first-admin.js'
import { passwordHash } from '../src/employee-session.js'
import { taipeiDate } from '../src/probation.js'
test('台幣記帳：依角色與部門、草稿、確認、重送、對帳、沖正、匯出',async()=>{
 process.env.APP_ENV='test';process.env.AUTH_MODE='admin'
 delete process.env.DATABASE_URL;delete process.env.PGLITE_DIR
 const db=await openDatabase(),app=buildApp(db)
 try{
  await migrate(db)
  await db.exec("INSERT INTO companies(id,code,name) VALUES(1,'A','甲'),(2,'B','乙'); INSERT INTO departments(id,company_id,code,name) VALUES(11,1,'ONE','部門一'),(12,1,'TWO','部門二')")
  const password=randomUUID()
  await createFirstAdmin(db,'auditor',1,password,true,'test')
  await db.exec("INSERT INTO group_permissions SELECT 1,unnest(ARRAY['cash.view','cash.direct','cash.confirm','cash.reverse','cash.export','cash.reconcile','bank.manage','bank.use','bank.balance','subjects.manage']); INSERT INTO permission_groups(id,code,name,created_for_company_id) VALUES(77,'DATA','登錄',1); INSERT INTO group_permissions VALUES(77,'cash.view'),(77,'cash.direct'),(77,'bank.use')")
  const [who]=await db.query<{id:number}>("INSERT INTO admin_accounts(company_id,login,password_hash) VALUES(1,'operator',$1) RETURNING id",[await passwordHash(password)])
  const [grant]=await db.query<{id:number}>('INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES($1,77,1,false) RETURNING id',[who!.id])
  await db.query('INSERT INTO admin_assignment_departments(assignment_id,company_id,department_id) VALUES($1,1,11)',[grant!.id])
  async function login(login:string){
   const r=await app.inject({method:'POST',url:'/api/v2/admin/session/login',headers:{'x-hr-request':'1'},payload:{login,password}})
   assert.equal(r.statusCode,200,r.body);return String(r.headers['set-cookie']).split(';')[0]!
  }
  const admin=await login('auditor'),operator=await login('operator')
  const overview=async(cookie:string)=>{
   const r=await app.inject({url:'/api/v2/admin/workspace',headers:{cookie}})
   assert.equal(r.statusCode,200,r.body);return r.json().data.cards as {label:string;value:number;path:string}[]
  }
  const card=(await overview(admin)).find(x=>x.label==='本月待審補卡')
  assert.equal(card?.value,0)
  assert.match(card?.path??'',/status=pending/)
  assert.equal((await overview(operator)).some(x=>x.label==='本月待審補卡'),false)

  async function call(path:string,payload?:object,code=200,cookie=admin,key=randomUUID()){
   const r=await app.inject({method:payload?'POST':'GET',url:'/api/v2/admin/finance/cashbook/'+path,payload,headers:{cookie,'x-hr-request':'1','idempotency-key':key}})
   assert.equal(r.statusCode,code,path+' '+r.body);return r.json().data
  }
  const day=taipeiDate(),query='companyId=1&month='+day.slice(0,7)
  const bank=await call('accounts',{companyId:1,name:'台幣戶頭',kind:'bank',openedOn:day,openingBalance:10000})
  const income=await call('subjects',{companyId:1,name:'收入',direction:'income'}),expense=await call('subjects',{companyId:1,name:'支出',direction:'expense'})
  await call('accounts',{companyId:2,name:'其他公司',kind:'cash',openedOn:day,openingBalance:0},403)
  const balance=()=>call('balance?companyId=1&accountId='+bank.id+'&cutoff='+day)
  const common={companyId:1,departmentId:11,accountId:bank.id,occurredOn:day}
  await call('entries',{...common,departmentId:12,subjectId:income.id,direction:'income',amount:2000,description:'不可寫'},403,operator)
  const i=await call('entries',{...common,subjectId:income.id,direction:'income',amount:2000,description:'測試收入'},200,operator)
  const e=await call('entries',{...common,subjectId:expense.id,direction:'expense',amount:1200,description:'=1+1'})
  assert.equal((await balance()).closing,'10000')
  const post={expectedVersion:1,reason:'已核對'}
  await call('entries/'+i.id+'/confirm',post,403,operator)
  await call('entries/'+i.id+'/confirm',post)
  const key=randomUUID()
  await call('entries/'+e.id+'/confirm',post,200,admin,key)
  await call('entries/'+e.id+'/confirm',post,200,admin,key)
  assert.equal((await balance()).closing,'10800')
  assert.equal((await call('entries?'+query)).expense,'1200')
  await call('export?'+query,undefined,403,operator)
  assert.match((await call('export?'+query)).csv,/"'=1\+1"/)
  const t=await call('reconciliations',{companyId:1,accountId:bank.id,checkedOn:day,actualBalance:10799,reason:'待查一元'})
  assert.equal(t.difference,'-1')
  assert.equal((await balance()).closing,'10800')
  await call('entries/'+e.id+'/reverse',{expectedVersion:2,occurredOn:day,reason:'更正'})
  await call('entries/'+e.id+'/reverse',{expectedVersion:3,occurredOn:day,reason:'重複'},409)
  assert.equal((await balance()).closing,'12000')
  const final=await call('entries?'+query)
  assert.equal(final.expense,'0');assert.equal(final.income,'2000')
  assert.equal((await call('reconciliations?companyId=1&accountId='+bank.id)).items[0].recordedBalance,'10800')
 }finally{await app.close();delete process.env.AUTH_MODE}
})
