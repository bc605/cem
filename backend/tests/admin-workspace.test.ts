import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { passwordHash } from '../src/employee-session.js'

test('後台使用獨立憑證、公司動作授權與可撤銷會話', async () => {
  process.env.APP_ENV = 'test'
  process.env.AUTH_MODE = 'admin'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase(),
    app = buildApp(db)
  try {
    await migrate(db)
    await migrate(db)
    const pw = 'test-admin-password',
      epw = 'test-employee-password'
    await db.exec(`INSERT INTO companies(id,code,name) VALUES(901,'AC','甲'),(902,'BC','乙');
      INSERT INTO departments(id,company_id,code,name) VALUES(901,901,'D','人資');
      INSERT INTO employees(id,company_id,department_id,name,email,hire_date)
      VALUES('E',901,901,'測試','same@example.test','2020-01-01');
      INSERT INTO permission_groups(id,code,name) VALUES(1,'USERS','使用者管理');
      INSERT INTO group_permissions VALUES(1,'system.users.view'),(1,'system.users.create');`)
    await db.query('INSERT INTO employee_credentials(employee_id,password_hash) VALUES($1,$2)', [
      'E',
      await passwordHash(epw)
    ])
    await db.query(
      `INSERT INTO employee_access_grants(employee_id,permission,company_id) VALUES('E','expense.view',901)`
    )
    await db.query(
      `INSERT INTO admin_accounts(id,company_id,login,password_hash) VALUES(101,901,'same@example.test',$1),(102,902,'other',$1)`,
      [await passwordHash(pw)]
    )
    await db.exec(
      'INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES(101,1,901,true)'
    )
    function request(path: string, cookie = '', payload?: Record<string, unknown>) {
      return app.inject({
        method: payload ? 'POST' : 'GET',
        url: '/api/v1/' + path,
        headers: { cookie, 'x-hr-request': '1' },
        payload
      })
    }
    const adminLogin = (password: string) =>
      request('admin/session/login', '', { login: 'same@example.test', password })
    const employee = await request('session/login', '', {
      email: 'same@example.test',
      password: epw
    })
    assert.equal(employee.statusCode, 200)
    const employeeCookie = String(employee.headers['set-cookie']).split(';')[0]!
    assert.equal((await adminLogin(epw)).statusCode, 401)
    assert.equal((await request('admin/users', employeeCookie)).statusCode, 401)
    assert.equal((await request('expense-claims?view=finance', employeeCookie)).statusCode, 403)
    const login = await adminLogin(pw)
    assert.equal(login.statusCode, 200)
    const cookie = String(login.headers['set-cookie']).split(';')[0]!
    assert.equal((await request('session', cookie)).statusCode, 401)
    assert.deepEqual(
      (await request('admin/users', cookie)).json().items.map((x: { id: number }) => x.id),
      [101]
    )
    assert.equal((await request('admin/users/102', cookie)).statusCode, 404)
    const data = { companyId: 902, login: 'NewUser', password: pw }
    assert.equal((await request('admin/users', cookie, data)).statusCode, 403)
    data.companyId = 901
    const created = await request('admin/users', cookie, data)
    assert.equal(created.statusCode, 201, created.body)
    assert.equal(
      (await request('admin/users', cookie, { ...data, login: 'newuser' })).statusCode,
      409
    )
    assert.equal(
      (await request('admin/users/' + created.json().id, cookie)).json().login,
      'NewUser'
    )
    assert.equal(
      (await db.query("SELECT id FROM audit_events WHERE entity_type='admin_account'")).length,
      1
    )
    const access = (id: number, change: object) =>
      app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/users/' + id + '/access',
        headers: { cookie, 'x-hr-request': '1' },
        payload: change
      })
    const disable = { action: 'status', enabled: false, version: 1, reason: '維護測試' }
    assert.equal((await access(created.json().id, disable)).statusCode, 403)
    await db.exec(
      "INSERT INTO group_permissions VALUES(1,'system.users.status'),(1,'system.users.reset')"
    )
    assert.equal((await access(102, disable)).statusCode, 404)
    assert.equal((await access(101, disable)).statusCode, 403)
    assert.equal((await access(created.json().id, disable)).statusCode, 200)
    assert.equal((await access(created.json().id, disable)).statusCode, 409)
    assert.equal(
      (
        await access(created.json().id, {
          action: 'reset',
          version: 2,
          reason: '重設',
          password: pw
        })
      ).statusCode,
      422
    )
    assert.equal((await request('admin/permission-groups', cookie)).statusCode, 403)
    await db.exec(`INSERT INTO group_permissions VALUES(1,'system.groups.view'),(1,'system.groups.create'),(1,'system.groups.edit');
      SELECT setval(pg_get_serial_sequence('permission_groups','id'),1,true)`)
    const path = 'admin/permission-groups'
    const draft = {
      companyId: 901,
      name: '讀取帳號',
      description: '驗收',
      enabled: true,
      permissions: ['system.users.view'],
      reason: '建檔'
    }
    assert.equal((await request(path, cookie, { ...draft, companyId: 902 })).statusCode, 403)
    assert.equal(
      (await request(path, cookie, { ...draft, permissions: ['payroll.export'] })).statusCode,
      403
    )
    const group = await request(path, cookie, draft)
    assert.equal(group.statusCode, 201, group.body)
    const groupPath = path + '/' + group.json().id
    const saved = (await request(groupPath, cookie)).json()
    assert.deepEqual(saved.permissions, ['system.users.view'])
    assert.equal(saved.editable, true)
    const update = {
      version: saved.version,
      name: '已停用',
      description: '',
      enabled: false,
      reason: '停用測試',
      permissions: []
    }
    const patch = () =>
      app.inject({
        method: 'PATCH',
        url: '/api/v1/' + groupPath,
        headers: { cookie, 'x-hr-request': '1' },
        payload: update
      })
    assert.equal((await patch()).statusCode, 200)
    assert.equal((await patch()).statusCode, 409)
    assert.equal((await request(groupPath, cookie)).json().enabled, false)
    assert.equal(
      (await db.query("SELECT id FROM audit_events WHERE entity_type='permission_group'")).length,
      2
    )
    await db.query(
      'INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES(102,$1,902,true)',
      [saved.id]
    )
    assert.equal((await request(groupPath, cookie)).json().editable, false)
    assert.equal((await patch()).statusCode, 403)
    await db.exec('UPDATE permission_groups SET enabled=false WHERE id=1')
    assert.equal((await request('admin/users', cookie)).statusCode, 403)
    assert.deepEqual((await request('admin/session', cookie)).json().grants, [])
    await db.exec('UPDATE admin_accounts SET enabled=false WHERE id=101')
    assert.equal((await request('admin/session', cookie)).statusCode, 401)
    await db.exec('UPDATE admin_accounts SET enabled=true WHERE id=101')
    assert.equal((await request('admin/session', cookie)).statusCode, 401)
    const last = String((await adminLogin(pw)).headers['set-cookie']).split(';')[0]!
    assert.equal((await request('admin/session/logout', last, {})).statusCode, 200)
    assert.equal((await request('admin/session', last)).statusCode, 401)
  } finally {
    await app.close()
    delete process.env.AUTH_MODE
  }
})
