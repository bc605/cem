import { randomUUID } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { passwordHash } from '../src/employee-session.js'

test('v0.4 組織分層人數、移動預覽、範圍重算、併發與啟停', async () => {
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
    let cookie = String(login.headers['set-cookie']).split(';')[0]!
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
    const org = await request('organization?asOf=2025-02-01')
    assert.equal(org.companies.length, 1)
    assert.equal(org.companies[0].totalCount, 3)
    assert.equal(org.teams[0].leaders, '組長')
    assert.equal(org.teams[0].memberCount, 1)
    assert.equal((await request('departments/71')).directCount, 1)
    assert.equal((await request('departments/73')).heads, '組長')
    assert.equal((await request('departments?parentId=71&asOf=2025-01-01')).items[0].totalCount, 0)
    await request('departments/72', 404)
    await request('departments/73/move/preview', 403, {
      expectedVersion: 1,
      parentId: 72,
    })
    const limited = cookie
    const manager = await app.inject({
      method: 'POST',
      url: '/api/v2/admin/session/login',
      headers: { 'x-hr-request': '1' },
      payload: { login: 'manager', password },
    })
    cookie = String(manager.headers['set-cookie']).split(';')[0]!
    await request('positions', 403, { name: '不可跨公司' })
    await request('companies/70/disable', 409, {
      expectedVersion: 1,
      reason: '仍使用',
    })
    await request('departments/71/move/preview', 422, {
      expectedVersion: 1,
      parentId: 73,
    })
    await request('departments/73/move/preview', 422, {
      expectedVersion: 1,
      parentId: 80,
    })
    const next = { expectedVersion: 1, parentId: 72, reason: '組織調整' }
    const preview = await request('departments/73/move/preview', 200, next)
    assert.equal(preview.lost, 1)
    assert.equal((await request('departments/73')).parentId, '71')
    await request('departments/73/move', 409, next)
    await request('departments/73/move', 200, {
      ...next,
      previewToken: preview.previewToken,
    })
    await request(
      'departments/73',
      409,
      { expectedVersion: 1, name: '過時修改', reason: '更新' },
      'PATCH'
    )
    const payload = { companyId: 70, departmentId: 72, name: '第二組' }
    const team = await request('teams', 201, payload, 'POST', 'repeat')
    assert.equal((await request('teams', 201, payload, 'POST', 'repeat')).id, team.id)
    await request('teams/' + team.id + '/disable', 200, {
      expectedVersion: 1,
      reason: '停用',
    })
    await request('teams/' + team.id + '/enable', 200, {
      expectedVersion: 2,
      reason: '啟用',
    })
    assert.equal((await request('departments?keyword=工程')).total, 1)
    assert.equal((await request('departments?keyword=找不到')).total, 0)
    await request('departments/71/disable', 409, { expectedVersion: 1, reason: '有人任職' })
    cookie = limited
    await request('departments/73', 404)
    assert.equal((await request('companies/70')).totalCount, 1)
    assert.equal((await request('teams')).total, 0)
  } finally {
    await app.close()
  }
})
