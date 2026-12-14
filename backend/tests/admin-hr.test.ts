import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { passwordHash } from '../src/employee-session.js'

test('HR 正式後台按部門讀寫，員工與憑證同時建立，衝突回復，既有人員可補開通', async () => {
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
      url: '/api/v1/admin/session/login',
      headers: { 'x-hr-request': '1' },
      payload: { login: 'hr-test', password }
    })
    const cookie = String(login.headers['set-cookie']).split(';')[0]!
    const call = (path: string, payload?: Record<string, unknown>) =>
      app.inject({
        method: payload ? 'POST' : 'GET',
        url: '/api/v1/admin/hr/' + path,
        headers: { cookie, 'x-hr-request': '1' },
        payload
      })
    const org = (await call('organization')).json()
    assert.deepEqual(
      org.departments.map((d: { id: number }) => d.id),
      [71]
    )
    assert.equal((await call('employees')).json().total, 1)
    assert.equal((await call('employees/hidden')).statusCode, 404)
    const form = {
      id: 'new',
      name: '新員工',
      hireDate: '2025-01-01',
      companyId: 70,
      departmentId: 71,
      email: 'new@example.test',
      password
    }
    assert.equal((await call('employees', { ...form, departmentId: 72 })).statusCode, 403)
    assert.equal((await call('employees', form)).statusCode, 201)
    assert.equal((await call('employees', { ...form, id: 'duplicate' })).statusCode, 409)
    assert.equal((await db.query("SELECT 1 FROM employees WHERE id='duplicate'")).length, 0)
    assert.equal((await call('employees/new')).json().accountStatus, '已開通')
    const provision = { action: 'provision', email: 'old@example.test', password, reason: '補建' }
    assert.equal((await call('employees/hidden/credentials', provision)).statusCode, 404)
    assert.equal((await call('employees/old/credentials', provision)).statusCode, 200)
    assert.equal((await call('employees/old/credentials', provision)).statusCode, 409)
    const employeeLogin = (pw: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/session/login',
        headers: { 'x-hr-request': '1' },
        payload: { email: provision.email, password: pw }
      })
    const before = await employeeLogin(password)
    assert.equal(before.statusCode, 200)
    assert.equal(
      (
        await call('employees/old/credentials', {
          ...provision,
          action: 'reset',
          password: password + '-new'
        })
      ).statusCode,
      200
    )
    assert.equal(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/session',
          headers: { cookie: String(before.headers['set-cookie']).split(';')[0]! }
        })
      ).statusCode,
      401
    )
    assert.equal((await employeeLogin(password)).statusCode, 401)
    assert.equal((await employeeLogin(password + '-new')).statusCode, 200)
    assert.equal(
      (await call('organization/companies', { name: '無權', companyId: 70, initialGroupId: 70 }))
        .statusCode,
      403
    )
  } finally {
    await app.close()
  }
})
