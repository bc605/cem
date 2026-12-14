import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { passwordHash } from '../src/employee-session.js'
import { reconcileLegacyGrants } from '../src/legacy-admin-grants.js'
import { createFirstAdmin } from '../src/first-admin.js'

test('首次初始化只授權指定公司且不能重跑覆寫', async () => {
  process.env.APP_ENV = 'test'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase()
  try {
    await migrate(db)
    await db.exec("INSERT INTO companies(code,name) VALUES('TEST','測試公司')")
    await assert.rejects(
      createFirstAdmin(db, 'first', 2, 'first-test-password', false, 'test'),
      /公司/
    )
    const id = await createFirstAdmin(db, 'first', 1, 'first-test-password', false, 'test')
    const grants = await db.query<{ permission: string; company_id: number }>(
      'SELECT * FROM admin_effective_grants WHERE account_id=$1',
      [id]
    )
    assert.ok(grants.some((g) => g.permission === 'system.users.assign'))
    assert.ok(grants.every((g) => g.permission.startsWith('system.') && g.company_id === 1))
    await assert.rejects(
      createFirstAdmin(db, 'another', 1, 'first-test-password', true, 'test'),
      /已關閉/
    )
  } finally {
    await db.close()
  }
})

test('逐筆指派、下層預設、按動作授權及既有授權移轉', async () => {
  process.env.APP_ENV = 'test'
  process.env.AUTH_MODE = 'admin'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase(),
    app = buildApp(db)
  try {
    await migrate(db)
    await migrate(db)
    await db.exec(`INSERT INTO companies(id,name,code) VALUES(901,'甲','A'),(902,'乙','B');
      INSERT INTO departments(id,company_id,code,name,parent_department_id) VALUES
      (11,901,'ENG','工程',null),(12,901,'OPS','營運',null),(13,901,'QA','品管',11),(14,901,'SUB','測試',13),(15,902,'B','乙部門',null);
      INSERT INTO permission_groups(id,code,name,created_for_company_id) VALUES(101,'A','委派',901),(102,'V','查看',901),(103,'E','編輯',901);
      INSERT INTO group_permissions VALUES(101,'system.users.view'),(101,'system.users.assign'),(101,'people.view'),
      (102,'people.view'),(103,'attendance.review'),(103,'attendance.view');
      INSERT INTO employees(id,company_id,department_id,name,email,hire_date) VALUES('E',901,11,'甲員','e@example.test','2020-01-01');`)
    const hash = await passwordHash('fixture-Password')
    await db.query("INSERT INTO employee_credentials(employee_id,password_hash) VALUES('E',$1)", [
      hash
    ])
    await db.query(
      "INSERT INTO admin_accounts(id,company_id,login,password_hash,employee_id) VALUES(101,901,'manager',$1,null),(102,901,'user',$1,'E'),(103,902,'outside',$1,null)",
      [hash]
    )
    await db.exec(`INSERT INTO admin_group_assignments(id,account_id,group_id,company_id,company_wide) VALUES(100,101,101,901,true),(101,101,103,901,false);
      INSERT INTO admin_assignment_departments(assignment_id,company_id,department_id) VALUES(101,901,12);
      INSERT INTO employee_access_grants(employee_id,permission,company_id,department_id) VALUES('E','people.view',901,11),('E','expense.allocate',901,12),('E','attendance.review',901,12),('E','attendance.view',901,12);`)
    const login = async (login: string) =>
      String(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/admin/session/login',
            headers: { 'x-hr-request': '1' },
            payload: { login, password: 'fixture-Password' }
          })
        ).headers['set-cookie']
      ).split(';')[0]!
    const manager = await login('manager'),
      user = await login('user')
    function request(
      path: string,
      method: 'GET' | 'POST' | 'PATCH' = 'GET',
      payload?: object,
      cookie = manager
    ) {
      return app.inject({
        url: '/api/v1/admin/' + path,
        method,
        headers: { cookie, 'x-hr-request': '1' },
        payload
      })
    }
    const path = 'users/102/group-assignments',
      draft = {
        companyId: 901,
        groupId: 102,
        companyWide: false,
        departments: [{ id: 11 }],
        reason: '測試指派'
      }
    assert.equal((await request('users/103/group-assignments')).statusCode, 404)
    assert.equal((await request(path, 'GET', undefined, user)).statusCode, 403)
    assert.equal(
      (await request(path, 'POST', { ...draft, departments: [{ id: 15 }] })).statusCode,
      422
    )
    assert.equal((await request(path, 'POST', { ...draft, departments: [] })).statusCode, 422)
    assert.equal((await request(path, 'POST', { ...draft, groupId: 103 })).statusCode, 403)
    assert.equal(
      (
        await request(path, 'POST', {
          ...draft,
          groupId: 103,
          departments: [{ id: 12, includeDescendants: true }]
        })
      ).statusCode,
      403
    )
    const create = await request(path, 'POST', draft)
    assert.equal(create.statusCode, 201, create.body)
    assert.equal((await request(path, 'POST', draft)).statusCode, 409)
    const id = create.json().id,
      detail = path + '/' + id
    const scopes = async () =>
      (await request('session', 'GET', undefined, user)).json().departmentGrants as {
        departmentId: number
        permission: string
      }[]
    assert.deepEqual(
      (await scopes()).map((g) => g.departmentId),
      [11]
    )
    const edit = {
      ...draft,
      version: 1,
      departments: [{ id: 11, includeDescendants: true }, { id: 12 }]
    }
    assert.equal((await request(detail, 'PATCH', edit)).statusCode, 200)
    assert.equal((await request(detail, 'PATCH', edit)).statusCode, 409)
    assert.equal(
      (await request(path, 'POST', { ...draft, groupId: 103, departments: [{ id: 12 }] }))
        .statusCode,
      201
    )
    assert.deepEqual(
      (await scopes())
        .filter((g) => g.permission === 'people.view')
        .map((g) => g.departmentId)
        .sort(),
      [11, 12, 13, 14]
    )
    assert.deepEqual(
      (await scopes())
        .filter((g) => g.permission === 'attendance.review')
        .map((g) => g.departmentId),
      [12]
    )
    await db.exec('UPDATE departments SET parent_department_id=12 WHERE id=13')
    assert.deepEqual(
      (await scopes())
        .filter((g) => g.permission === 'people.view')
        .map((g) => g.departmentId)
        .sort(),
      [11, 12]
    )
    assert.equal(
      (await request(detail, 'PATCH', { version: 2, revoke: true, reason: '撤銷' })).statusCode,
      200
    )
    assert.deepEqual((await scopes()).map((g) => g.permission).sort(), [
      'attendance.review',
      'attendance.view'
    ])
    const preview = await reconcileLegacyGrants(db, 'E', 102, false, 'test')
    assert.deepEqual(preview.missing, ['people.view/901/11'])
    assert.deepEqual(preview.extra, [])
    assert.equal((await reconcileLegacyGrants(db, 'E', 102, true, 'test')).added, 1)
    const again = await reconcileLegacyGrants(db, 'E', 102, true, 'test')
    assert.equal(again.added, 0)
    assert.deepEqual(again.afterExtra, [])
    assert.deepEqual(again.afterMissing, [])
    await db.exec(
      'UPDATE admin_group_assignments SET enabled=false WHERE id IN (SELECT assignment_id FROM legacy_admin_grant_imports)'
    )
    await assert.rejects(reconcileLegacyGrants(db, 'E', 102, true, 'test'), /差異/)
    await assert.rejects(reconcileLegacyGrants(db, 'E', 101, true, 'test'), /已連結/)
    assert.equal(
      (await db.query("SELECT id FROM audit_events WHERE entity_type='admin_group_assignment'"))
        .length,
      5
    )
  } finally {
    await app.close()
    delete process.env.AUTH_MODE
  }
})
