import { applyDueEmployment } from '../src/employees.js'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { passwordHash } from '../src/employee-session.js'

test('v0.4 人員權限、同號隔離、憑證撤銷與跨公司預約異動', async () => {
  process.env.APP_ENV = 'test'
  process.env.AUTH_MODE = 'admin'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase(),
    app = buildApp(db)
  const password = 'hr-test-password-2026'
  try {
    await migrate(db)
    await db.exec(`INSERT INTO companies(id,code,name) VALUES(70,'C','甲');
      INSERT INTO departments(id,company_id,code,name) VALUES(71,70,'ENG','工程'),(72,70,'OPS','營運');
      INSERT INTO employees(id,name,hire_date,company_id,department_id) VALUES('old','同部門','2025-01-01',70,71),('hidden','他部門','2025-01-01',70,72);
      INSERT INTO permission_groups(id,code,name) VALUES(70,'HR','HR');
      INSERT INTO group_permissions VALUES(70,'people.view'),(70,'people.create'),(70,'people.credentials'),(70,'organization.view');`)
    await db.query(
      "INSERT INTO admin_accounts(id,company_id,login,password_hash) VALUES(70,70,'hr-test',$1)",
      [await passwordHash(password)]
    )
    await db.exec(`INSERT INTO admin_group_assignments(id,account_id,group_id,company_id,company_wide) VALUES(70,70,70,70,false);
      INSERT INTO admin_assignment_departments(assignment_id,department_id,company_id) VALUES(70,71,70)`)
    const login = await app.inject({
      method: 'POST',
      url: '/api/v2/admin/session/login',
      headers: { 'x-hr-request': '1' },
      payload: { login: 'hr-test', password },
    })
    const cookie = String(login.headers['set-cookie']).split(';')[0]!
    await db.exec(`INSERT INTO companies(id,code,name) VALUES(80,'OTHER','其他');
       INSERT INTO departments(id,company_id,code,name,parent_department_id) VALUES(73,70,'SUB','子部門',71),(80,80,'X','他公司',null);
       INSERT INTO teams(id,department_id,code,name) VALUES(77,73,'T','第一組');
       INSERT INTO employees(id,name,hire_date,company_id,department_id,team_id,is_team_leader,is_department_head,status)
       VALUES ('sub','組長','2025-02-01',70,73,77,true,true,'active'),('later','未到職','2099-01-01',70,73,77,false,false,'active'),
       ('leave','留停','2025-02-01',70,73,null,false,false,'on_leave'),('gone','離職','2025-01-01',70,73,null,false,false,'departed');
       UPDATE admin_assignment_departments SET include_descendants=true WHERE assignment_id=70;
       INSERT INTO permission_groups(id,code,name) VALUES(80,'ADMIN','維護');
       INSERT INTO group_permissions VALUES(80,'organization.manage'),(80,'organization.view'),(80,'people.view'),(80,'organization.positions');
       INSERT INTO admin_accounts(id,company_id,login,password_hash) SELECT 80,70,'manager',password_hash FROM admin_accounts WHERE id=70;
       INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES(80,80,70,true)`)
    async function request(
      path: string,
      status = 200,
      payload?: Record<string, unknown>,
      method: 'GET' | 'POST' | 'PATCH' = payload ? 'POST' : 'GET',
      key: string = randomUUID()
    ) {
      const res = await app.inject({
        method,
        url: '/api/v2/admin/hr/' + path,
        headers: { cookie, 'x-hr-request': '1', 'idempotency-key': key },
        payload,
      })
      assert.equal(res.statusCode, status, path + ' ' + res.body.slice(0, 250))
      return res.json().data
    }

    const form = {
      employeeNo: '00013',
      name: '驗收員工',
      loginEmail: 'demo13@example.test',
      companyId: 70,
      departmentId: 71,
      hireDate: '2025-01-01',
      nickname: 'Demo',
      phone: '0900000000',
    }
    await request('employees', 403, { ...form, nationalId: 'hidden' })
    await request('employees', 422, { ...form, initialPassword: password })
    const { employeeId: id } = await request('employees', 201, form)
    assert.notEqual(id, form.employeeNo)
    const path = 'employees/' + id
    const get = () => request(path)
    const emp = await get()
    assert.equal(emp.employeeNo, '00013')
    assert.equal(emp.accountStatus, '未開通')
    await request('employees', 409, { ...form, loginEmail: 'other@example.test' })
    await request('employees', 409, { ...form, employeeNo: 'x1' })
    assert.equal((await request('employees?search=x1')).total, 0)
    const action = async (op: string, code = 200) =>
      request(path + '/credentials/' + op, code, {
        expectedVersion: (await get()).version,
        reason: '驗收',
        ...(op === 'reset-password' ? { initialPassword: password + '2' } : {}),
        ...(op === 'provision' ? { initialPassword: password } : {}),
      })
    await action('disable', 403)
    await action('provision', 403)
    await db.exec(
      "INSERT INTO group_permissions SELECT 70,unnest(ARRAY['people.status','people.reset','people.edit','people.transfer'])"
    )
    const session = async (pass = password, status = 200) => {
      const r = await app.inject({
        method: 'POST',
        url: '/api/v1/session/login',
        headers: { 'x-hr-request': '1' },
        payload: { email: form.loginEmail, password: pass },
      })
      assert.equal(r.statusCode, status, r.body)
      return String(r.headers['set-cookie']).split(';')[0]!
    }
    await session(password, 401)
    await db.exec("INSERT INTO group_permissions VALUES(70,'people.activate')")
    await action('provision')
    assert.equal((await get()).accountStatus, '已開通')
    assert.ok((await get()).version > emp.version)
    const empCookie = await session()
    await action('disable')
    await session(password, 401)
    assert.equal(
      (await app.inject({ url: '/api/v1/session', headers: { cookie: empCookie } })).statusCode,
      401
    )
    assert.equal((await get()).accountStatus, '停用')
    assert.equal((await db.query('SELECT * FROM employee_sessions')).length, 0)
    await action('enable')
    await session()
    await action('reset-password')
    assert.equal((await db.query('SELECT * FROM employee_sessions')).length, 0)
    await session(password, 401)
    await session(password + '2')
    await request(path + '/compensation', 403)
    await request(path + '/slips', 403)
    await request(path + '/attachments', 403)
    await request(path + '/attendance?asOf=2026-01-01', 403)
    await db.exec(
      "INSERT INTO group_permissions SELECT 70,unnest(ARRAY['compensation.view','attendance.view','attachments.read'])"
    )
    await db.exec(`INSERT INTO attendance_settings(id,code,kind,name,starts,config) VALUES
      (7701,'test-shift','duty','日班','2025-01-01','{}'),(7702,'test-leave','leave','事假','2025-01-01','{}');
      INSERT INTO attendance_leave_entries(id,employee_id,duty_id,leave_id,work_date,start_min,end_min,minutes,reason)
        VALUES(7703,'old',7701,7702,'2025-03-11',540,600,60,'撤假權限驗收');
      INSERT INTO group_permissions VALUES(70,'leave.review')`)
    const decision = (action: string) => app.inject({
      method: 'POST',
      url: '/api/v1/admin/hr/records/leave-records/7703/decision',
      headers: { cookie, 'x-hr-request': '1' },
      payload: { action, reason: '撤假權限驗收' },
    })
    assert.equal((await decision('withdraw')).statusCode, 403)
    await db.exec(`UPDATE group_permissions SET permission='leave.revoke'
      WHERE group_id=70 AND permission='leave.review'`)
    assert.equal((await decision('reject')).statusCode, 403)
    const withdrawn = await decision('withdraw')
    assert.equal(withdrawn.statusCode, 200, withdrawn.body)
    assert.equal((await db.query('SELECT status FROM attendance_leave_entries WHERE id=7703'))[0]?.status, 'withdrawn')
    const salary = {
      details: { regularSalary: 50000, payment: '現金' },
      effectiveFrom: '2026-01-01',
      expectedVersion: 0,
      reason: '驗收',
    }
    await request(path + '/compensation/versions', 403, salary)
    const assignment = {
      effectiveFrom: '2026-01-01',
      expectedVersion: 0,
      pointVersionIds: [],
      leaveGroupVersionIds: [],
      annualRuleVersionId: null,
      dutyVersionId: null,
      previousDuty: null,
      previousStart: null,
      isRemote: true,
      remoteTo: '2026-01-31',
      reason: '遠端',
    }
    await request(path + '/attendance/versions', 403, assignment)
    await request(path + '/attachments', 403, { filename: 'fixture.txt', content: 'dGVzdA==' })
    await db.exec(
      "INSERT INTO group_permissions SELECT 70,unnest(ARRAY['compensation.edit','attendance.assign','attachments.upload'])"
    )
    await request(path + '/compensation/versions', 200, salary)
    assert.equal((await request(path + '/compensation?asOf=2026-01-02')).regularSalary, 50000)
    assert.equal((await request(path + '/compensation?asOf=2025-12-31')).regularSalary, undefined)
    await request(path + '/compensation/versions', 409, salary)
    await request(path + '/attendance/versions', 200, assignment)
    assert.equal((await request(path + '/attendance?asOf=2026-01-02')).remote, true)
    assert.equal((await request(path + '/attendance?asOf=2025-12-31')).remote, false)
    assert.equal((await request(path + '/attendance/history'))[0].reason, '遠端')
    await request(path + '/attendance/versions', 422, { ...assignment, remoteTo: '2025-12-31' })
    await db.exec(`INSERT INTO attendance_settings(id,code,kind,name,starts,status,config) VALUES
      (7790,'old-point','point','原打卡點','2025-01-01','published','{"kind":"point"}'),
      (7791,'other-point','point','未指派點','2025-01-01','published','{"kind":"point"}');
      INSERT INTO employee_attendance_access(employee_id,starts,points,leaves)
      VALUES('old','2025-01-01',ARRAY[7790],'{}')`)
    const accessPath = 'employees/old/attendance'
    const current = await request(accessPath + '?asOf=2026-01-01')
    assert.deepEqual(current.legacyLabels, [{id:'7790',kind:'point',name:'原打卡點',version:1}])
    const retain = { ...assignment, expectedVersion:current.revision, previousStart:current.starts }
    await request(accessPath + '/versions',404,{...retain,pointVersionIds:[7791]})
    await request(accessPath + '/versions',200,{...retain,pointVersionIds:[7790]})
    assert.deepEqual((await request(accessPath + '?asOf=2026-01-02')).points,[7790])
    const formFile=new FormData()
    formFile.set('parentId',id)
    formFile.set('purpose','employee')
    formFile.set('file',new Blob(['%PDF-1.7 test'],{type:'application/pdf'}),'fixture.pdf')
    const body=new Response(formFile)
    const file=await app.inject({method:'POST',url:'/api/v2/admin/files',headers:{cookie,'x-hr-request':'1','content-type':body.headers.get('content-type')!,'idempotency-key':randomUUID()},payload:Buffer.from(await body.arrayBuffer())})
    assert.equal(file.statusCode,201)
    const fileId=file.json().data.fileId
    await request('employees/old/attachments',404,{fileId,purpose:'加保'})
    const f=await request(path+'/attachments',201,{fileId,purpose:'加保'})
    await request('employees/old/attachments/' + f.id, 404)
    assert.equal((await request(path + '/attachments'))[0].purpose, '加保')
    await request(
      path,
      409,
      { name: 'stale', expectedVersion: emp.version, reason: '修改' },
      'PATCH'
    )
    const edit = {
      name: '改名',
      expectedVersion: (await get()).version,
      reason: '修改',
      nationalId: 'secret-test',
      birthday: '2000-01-01',
      note: '說明',
    }
    await request(path, 403, edit, 'PATCH')
    await db.exec("INSERT INTO group_permissions VALUES(70,'people.sensitive')")
    await request(path, 200, edit, 'PATCH')
    assert.equal((await get()).birthday, edit.birthday)
    assert.equal((await request('employees?search=00013')).items[0].birthday, edit.birthday)
    assert.equal((await get()).nationalId, 'secret-test')
    assert.equal((await get()).phone, form.phone)
    assert.equal((await request('employees?search=00013')).items[0].nationalId, undefined)
    await db.exec(
      "DELETE FROM group_permissions WHERE group_id=70 AND permission='people.sensitive'"
    )
    assert.equal((await get()).nationalId, null)
    assert.equal((await get()).birthday, null)
    assert.equal((await request('employees?search=00013')).items[0].birthday, null)
    await request(path, 403, { expectedVersion: (await get()).version, birthday: null, reason: '未授權不得清除生日' }, 'PATCH')
    const move = {
      employeeId: id,
      kind: 'transfer',
      target: {
        companyId: 80,
        departmentId: 80,
        employeeNo: '00014',
        teamId: null,
        positionId: null,
        supervisorId: null,
        isTeamLeader: false,
        isDepartmentHead: false,
      },
      effectiveFrom: '2099-06-01',
      reason: '調動',
      expectedVersion: (await get()).version,
    }
    await request('employment-changes/preview', 403, move)
    await db.exec(
      'INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES(70,70,80,true)'
    )
    const second = await request('employees', 201, {
      ...form,
      loginEmail: 'second@example.test',
      companyId: 80,
      departmentId: 80,
    })
    assert.notEqual(second.employeeId, id)
    assert.equal((await request('employees?search=00013')).total, 2)
    await request('employment-changes', 409, {
      ...move,
      target: { ...move.target, employeeNo: '00013' },
    })
    await request('employment-changes/preview', 200, move)
    await request('employment-changes', 200, move)
    assert.equal((await get()).companyId, '70')
    await request('employment-changes', 409, { ...move, expectedVersion: (await get()).version })
    await applyDueEmployment(db, '2099-06-01')
    await applyDueEmployment(db, '2099-06-02')
    assert.equal((await get()).employeeNo, '00014')
    assert.equal(
      (await db.query("SELECT department_id FROM employee_scope_at($1,'2099-05-30')", [id]))[0]
        ?.department_id,
      71
    )
    assert.equal(
      (await db.query('SELECT department_id FROM employee_scope_at($1,null)', [id]))[0]
        ?.department_id,
      80
    )
    assert.equal(
      (await request('employment-changes?month=2099-06&status=轉調&employeeId=' + id)).items[0]
        .employeeNo,
      '00014'
    )
    assert.equal((await get()).companyId, '80')
    assert.equal(
      (await db.query('SELECT * FROM employment_terms WHERE employee_id=$1', [id])).length,
      2
    )
  } finally {
    await app.close()
  }
})
