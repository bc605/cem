import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { createFirstAdmin } from '../src/first-admin.js'
import { passwordHash } from '../src/employee-session.js'

test('舊連結解除後撤回管理權，員工會話不變，重設與重新指派完成才可啟用', async () => {
  process.env.APP_ENV = 'test'
  process.env.AUTH_MODE = 'admin'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase(), app = buildApp(db)
  try {
    await migrate(db)
    await db.exec(`INSERT INTO companies(id,code,name) VALUES(1,'TEST','測試公司');
      INSERT INTO departments(id,company_id,code,name) VALUES(1,1,'A','部門甲'),(2,1,'B','部門乙');
      INSERT INTO employees(id,company_id,department_id,name,email,hire_date)
        VALUES('staff',1,1,'測試員工','staff@example.test','2020-01-01');`)
    const rootPw=randomUUID(), oldPw=randomUUID(), newPw=randomUUID(), employeePw=randomUUID()
    await createFirstAdmin(db,'root',1,rootPw,true,'test')
    await db.query('INSERT INTO employee_credentials(employee_id,password_hash) VALUES($1,$2)',['staff',await passwordHash(employeePw)])
    const [target]=await db.query<{id:number}>(
      "INSERT INTO admin_accounts(company_id,login,employee_id,password_hash) VALUES(1,'legacy','staff',$1) RETURNING id",
      [await passwordHash(oldPw)]
    )
    const id=target!.id
    await db.exec("INSERT INTO permission_groups(code,name,created_for_company_id) VALUES('PEOPLE','查人員',1)")
    const [group]=await db.query<{id:number}>("SELECT id FROM permission_groups WHERE code='PEOPLE'")
    await db.query("INSERT INTO group_permissions VALUES($1,'people.view')",[group!.id])
    await db.query('INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES($1,$2,1,true)',[id,group!.id])
    async function send(method:'POST'|'PATCH'|'GET',url:string,status:number,payload?:Record<string,unknown>,cookie?:string) {
      const res=await app.inject({method,url,payload,headers:{'x-hr-request':'1','idempotency-key':randomUUID(),...(cookie?{cookie}:{})}})
      assert.equal(res.statusCode,status,url+' '+res.body)
      return res
    }
    const admin=(url:string)=>'/api/v2/admin/'+url
    const getCookie=(res:Awaited<ReturnType<typeof send>>)=>String(res.headers['set-cookie']).split(';')[0]!
    const root=getCookie(await send('POST',admin('session/login'),200,{login:'root',password:rootPw}))
    const old=getCookie(await send('POST',admin('session/login'),200,{login:'legacy',password:oldPw}))
    const staff=getCookie(await send('POST','/api/v1/session/login',200,{email:'staff@example.test',password:employeePw}))
    const targetPath=admin('users/'+id)
    const edit=()=>({employeeId:null,expectedVersion:1,reason:'獨立帳號遷移'})
    await send('PATCH',targetPath,404,edit(),old)
    await send('PATCH',targetPath,200,edit(),root)
    await send('GET',admin('session'),401,undefined,old)
    await send('GET','/api/v1/session',200,undefined,staff)
    const read = async () => (await db.query<{enable:boolean; requires_reset:boolean; version:number; employee_id:string|null}>(
      'SELECT enabled AS enable,independent_reset_required AS requires_reset,version,employee_id FROM admin_accounts WHERE id=$1',[id]
    ))[0]!
    assert.deepEqual(await read(),{enable:false,requires_reset:true,version:2,employee_id:null})
    const enabledAssignments=()=>db.query('SELECT id FROM admin_group_assignments WHERE account_id=$1 AND enabled',[id])
    assert.equal((await enabledAssignments()).length,0)
    await send('POST',targetPath+'/enable',409,{expectedVersion:2,reason:'先檢查未重設'},root)
    await send('POST',targetPath+'/reset-password',200,{expectedVersion:2,reason:'重設獨立密碼',initialPassword:newPw},root)
    await send('POST',targetPath+'/enable',409,{expectedVersion:3,reason:'先檢查未授權'},root)
    await send('POST',targetPath+'/group-assignments',201,{
      companyId:1,groupId:group!.id,scopeType:'departments',departments:[{departmentId:1,includeDescendants:false}],reason:'只授甲部門查閱'
    },root)
    await send('POST',targetPath+'/enable',200,{expectedVersion:3,reason:'完成獨立啟用'},root)
    await send('POST',admin('session/login'),401,{login:'legacy',password:oldPw})
    const newSession=getCookie(await send('POST',admin('session/login'),200,{login:'legacy',password:newPw}))
    await db.exec("UPDATE employees SET department_id=2 WHERE id='staff'")
    await send('GET',admin('session'),200,undefined,newSession)
    await db.exec("UPDATE employees SET status='departed' WHERE id='staff'")
    await send('GET','/api/v1/session',401,undefined,staff)
    await send('GET',admin('session'),200,undefined,newSession)
    assert.equal((await db.query("SELECT id FROM audit_events WHERE action='detach_legacy_employee'")).length,1)
  } finally {
    await app.close()
    delete process.env.AUTH_MODE
  }
})
