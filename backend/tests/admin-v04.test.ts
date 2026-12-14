import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { createFirstAdmin } from '../src/first-admin.js'

test('v0.4 公司隔離、常備交接、角色預覽、帳號生命週期及命令去重', async () => {
  process.env.AUTH_MODE = 'admin'
  process.env.APP_ENV = 'test'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase(),
    app = buildApp(db)
  const pw = randomUUID(),
    password = randomUUID()
  try {
    await migrate(db)
    await migrate(db)
    await db.exec(`INSERT INTO companies(id,code,name) VALUES(1,'C1','甲'),(2,'C2','乙');
   INSERT INTO departments(id,code,name,company_id,parent_department_id) VALUES(1,'D1','一',1,null),(2,'D2','二',1,1),(3,'D3','三',2,null);
   INSERT INTO employees(id,company_id,department_id,name,hire_date) VALUES('E',1,1,'測試','2025-01-01'),('F',2,3,'測試二','2025-01-01');
   INSERT INTO employee_numbers VALUES(1,'0007','E'),(2,'0007','F');
   INSERT INTO employment_terms(employee_id,employee_no,company_id,department_id,from_date,source_event) VALUES('E','0007',1,1,'2025-01-01','hire')`)
    await assert.rejects(
      db.exec(
        "INSERT INTO employment_terms(employee_id,employee_no,company_id,department_id,from_date,source_event) VALUES('E','0007',1,2,'2025-02-01','move')"
      )
    )
    const root = await createFirstAdmin(db, 'root', 1, pw, true, 'test')
    await db.exec(
      "INSERT INTO group_permissions VALUES(1,'activity.view'),(1,'activity.export'),(1,'subjects.view'),(1,'cash.view')"
    )
    let cookie = ''
    async function send(
      path: string,
      status = 200,
      payload?: Record<string, unknown>,
      key: string = randomUUID(),
      method: 'GET' | 'PATCH' | 'POST' = payload ? 'POST' : 'GET',
      session = cookie
    ) {
      const res = await app.inject({
        method,
        url: '/api/v2/admin/' + path,
        headers: { cookie: session, 'x-hr-request': '1', 'idempotency-key': key },
        payload
      })
      assert.equal(res.statusCode, status, path + ' ' + res.body.substring(0, 210))
      assert.ok(res.json().requestId)
      if (path === 'session/login' && status === 200)
        return String(res.headers['set-cookie']).split(';')[0]!
      return res.json().data
    }
    await send('users', 401)
    cookie = await send('session/login', 200, { login: 'root', password: pw })
    assert.equal((await send('session')).id, String(root))
    await send('workspace')
    await send('options/groups?companyId=1')
    assert.equal((await send('options/departments?companyId=1')).length, 2)
    await send('options/departments?companyId=2', 403)
    await db.exec(
      "INSERT INTO job_runs(kind,business_key,company_id,requested_by,required_permission) VALUES('example','one',1,1,'people.view'),('example','two',2,1,'people.view')"
    )
    assert.equal((await send('jobs/1')).state, 'pending')
    await send('jobs/2', 404)
    const file = new FormData()
    file.set('purpose', 'employee')
    file.set('parentId', 'E')
    file.set('file', new Blob(['%PDF-1.7 test'], { type: 'application/pdf' }), 'file.pdf')
    const body = new Response(file)
    const upload = await app.inject({
      method: 'POST',
      url: '/api/v2/admin/files',
      headers: {
        cookie,
        'x-hr-request': '1',
        'idempotency-key': randomUUID(),
        'content-type': body.headers.get('content-type')!
      },
      payload: Buffer.from(await body.arrayBuffer())
    })
    assert.equal(upload.statusCode, 201, upload.body)
    const fileUrl = '/api/v2/admin/files/' + upload.json().data.fileId
    assert.equal(
      (await app.inject({ method: 'GET', url: fileUrl, headers: { cookie } })).body,
      '%PDF-1.7 test'
    )
    await send('finance/register/subjects')
    await send('finance/register/cash-records')
    await send('options/employees?companyId=2', 404)
    const groupInput = {
      companyId: '1',
      name: '限定人事',
      description: '測試',
      enabled: true,
      actionCodes: ['people.view'],
      reason: '測試建立'
    }
    const g = await send('permission-groups', 201, groupInput, 'g')
    assert.equal((await send('permission-groups', 201, groupInput, 'g')).id, g.id)
    await send('permission-groups', 409, { ...groupInput, name: '不同' }, 'g')
    await send('permission-groups', 403, { ...groupInput, actionCodes: ['bank.use'] })
    await send('permission-groups/1/disable', 409, {
      expectedVersion: 1,
      reason: '不可停用常備角色'
    })
    const group = 'permission-groups/' + g.id
    await send(group + '/copy', 201, {
      companyId: 1,
      name: '副本',
      expectedVersion: 1,
      reason: '複製'
    })
    assert.equal((await send('permission-groups?keyword=副本')).total, 1)
    const create = {
      login: 'second',
      displayName: '測試管理員',
      initialPassword: pw,
      companyId: '1'
    }
    const a = await send('users', 201, create, 'create')
    assert.equal((await send('users', 201, create, 'create')).id, a.id)
    await send('users', 409, create)
    await send('users', 422, { ...create, login: 'third', employeeId: 'E' })
    await send('users', 422, { ...create, login: 'fourth', employeeId: 'F' })
    await send('users', 403, { ...create, login: 'other', employeeId: null, companyId: 2 })
    assert.equal((await send('users?status=enabled&companyId=1&keyword=測試')).total, 1)
    const user = 'users/' + a.id
    await send(user, 422, { employeeId: 'E', expectedVersion: 1, reason: '不得連結' }, undefined, 'PATCH')
    // Simulate a legacy linked account restored from an older installation.
    await db.query("UPDATE admin_accounts SET employee_id='E' WHERE id=$1", [a.id])
    await send(user + '/standing', 409, { expectedVersion: 1, reason: '舊連結未處理' })
    await send(
      user,
      200,
      { displayName: '新名稱', expectedVersion: 1, reason: '修改' },
      undefined,
      'PATCH'
    )
    assert.equal((await send(user)).displayName, '新名稱')
    const assignment = {
      companyId: 1,
      groupId: g.id,
      scopeType: 'departments',
      departments: [{ departmentId: 1, includeDescendants: true }],
      reason: '部門指派'
    }
    const grant = await send(user + '/group-assignments', 201, assignment)
    await send(user + '/group-assignments', 422, {
      ...assignment,
      departments: [{ departmentId: 3 }]
    })
    assert.equal((await send(group + '/preview', 200, { enabled: false })).accounts.length, 1)
    assert.equal((await send(user + '/preview', 200, { enabled: false })).after.length, 0)
    const child = await send(
      'session/login',
      200,
      { login: 'second', password: pw },
      undefined,
      'POST',
      ''
    )
    const asChild = (path: string, status = 200) =>
      send(path, status, undefined, undefined, 'GET', child)
    assert.equal((await asChild('session')).departmentGrants.length, 2)
    assert.deepEqual((await asChild('session')).availablePages, ['D01', 'H01', 'H07', 'H11'])
    await asChild('users', 403)
    await asChild('files/' + upload.json().data.fileId, 404)
    await send(group + '/disable', 200, { expectedVersion: 1, reason: '停用' })
    assert.equal((await asChild('session')).departmentGrants.length, 0)
    await send(group + '/enable', 409, { expectedVersion: 1, reason: '舊版本' })
    await send(group + '/enable', 200, { expectedVersion: 2, reason: '重啟' })
    await send(user + '/group-assignments/' + grant.id + '/revoke', 200, {
      expectedVersion: 1,
      reason: '撤銷'
    })
    assert.equal((await asChild('session')).departmentGrants.length, 0)
    await send(user + '/disable', 200, { expectedVersion: 2, reason: '停用' })
    await asChild('session', 401)
    await send(user + '/enable', 200, { expectedVersion: 3, reason: '啟用' })
    await asChild('session', 401)
    await send(user + '/reset-password', 200, {
      expectedVersion: 4,
      initialPassword: password,
      reason: '重設'
    })
    await send('session/login', 401, { login: 'second', password: pw }, undefined, 'POST', '')
    await send('session/login', 200, { login: 'second', password }, undefined, 'POST', '')
    await send(user + '/group-assignments', 201, assignment)
    await db.exec("UPDATE employees SET status='on_leave' WHERE id='E'")
    assert.equal((await send(user)).enabled, false)
    await send(user + '/enable', 409, { expectedVersion: 6, reason: '留停不得啟用' })
    await db.exec("UPDATE employees SET status='active' WHERE id='E'")
    assert.equal((await send(user)).enabled, false)
    await send(user + '/enable', 200, { expectedVersion: 6, reason: '復職' })
    await db.exec("UPDATE employees SET department_id=2 WHERE id='E'")
    assert.equal((await send(user)).enabled, false)
    assert.equal((await send(user + '/group-assignments')).items.length, 0)
    await send(user + '/enable', 409, { expectedVersion: 8, reason: '尚未重新指派' })
    await send(user + '/group-assignments', 201, assignment)
    await send(user + '/enable', 200, { expectedVersion: 8, reason: '重新指派後啟用' })
    await db.exec("UPDATE employees SET company_id=2,department_id=3 WHERE id='E'")
    assert.equal(
      (await db.query("SELECT id FROM outbox_events WHERE kind='admin.transfer'")).length,
      1
    )
    assert.equal((await send(user)).enabled, true)
    assert.equal((await send(user + '/group-assignments')).items[0].companyId, '1')
    const moved=await send(user)
    assert.equal(moved.transferPending,true)
    await send(user+'/retain',200,{expectedVersion:moved.version,reason:'確認保留'})
    assert.equal((await send(user)).transferPending,false)
    const successor = await send('users', 201, { ...create, login: 'backup', employeeId: null })
    const next = 'users/' + successor.id
    await send(next + '/standing', 409, { expectedVersion: 1, reason: '尚無常備管理權' })
    await send(next + '/group-assignments', 201, {
      companyId: '1',
      groupId: '1',
      scopeType: 'company',
      reason: '交接'
    })
    await send(next + '/standing', 200, { expectedVersion: 1, reason: '完成交接' })
    assert.equal((await send(next)).standing, true)
    assert.equal((await send('users/' + root)).standing, false)
    const events = await send('audit-events/export', 200, {})
    const first = await send('audit-events/' + events.items[0].id)
    assert.equal(first.id, events.items[0].id)
    assert.ok(events.items.some((e: { result: string }) => e.result === '失敗'))
    assert.ok(events.items.some((e: { action: string }) => e.action === 'reset_password'))
    assert.ok(!JSON.stringify(events).includes(password))
    assert.equal((await send('audit-events?companyId=2')).total, 0)
    assert.ok(!JSON.stringify(await db.query('SELECT * FROM command_receipts')).includes(pw))
  } finally {
    await app.close()
    delete process.env.AUTH_MODE
  }
})
