import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/db.js'
import { buildApp } from '../src/app.js'
import { migrate } from '../src/migrate.js'
import { passwordHash } from '../src/employee-session.js'

test('員工、組長、人資與薪資權限依當下身分及部門生效', async () => {
  process.env.APP_ENV = 'test'
  process.env.AUTH_MODE = 'employee'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase(),
    app = buildApp(db)
  try {
    await migrate(db)
    await db.exec(`INSERT INTO companies(id,code,name) VALUES(700,'C700','公司');
      INSERT INTO departments(id,company_id,code,name) VALUES(701,700,'D1','一部'),(702,700,'D2','二部');
      INSERT INTO teams(id,department_id,code,name) VALUES(701,701,'T','第一組');
      INSERT INTO employees(id,company_id,department_id,team_id,name,email,hire_date,is_team_leader) VALUES
       ('E',700,701,701,'員工','e@example.test','2020-01-01',false),
       ('L',700,701,701,'組長','l@example.test','2020-01-01',true),
       ('H',700,702,NULL,'人資','h@example.test','2020-01-01',false),
       ('P',700,702,NULL,'薪資','p@example.test','2020-01-01',false);
      INSERT INTO employee_attachments(employee_id,filename,content) VALUES('E','attachment.txt',decode('41','hex'));`)
    const pw = 'fixture-password-unique',
      hash = await passwordHash(pw)
    await db.query(
      'INSERT INTO employee_credentials(employee_id,password_hash) SELECT id,$1 FROM employees WHERE company_id=700',
      [hash]
    )
    await db.exec(`INSERT INTO employee_access_grants(employee_id,permission,company_id,department_id) VALUES
      ('H','people.view',700,701),('H','attendance.view',700,701),('H','attendance.review',700,701),
      ('P','payroll.view',700,701),('P','payroll.export',700,702)`)
    const login = async (id: string, password = pw) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/session/login',
        headers: { 'x-hr-request': '1' },
        payload: { email: id + '@example.test', password }
      })
    assert.equal((await login('e', 'wrong')).statusCode, 401)
    async function cookie(id: string) {
      const r = await login(id)
      assert.equal(r.statusCode, 200, r.body)
      const c = String(r.headers['set-cookie'])
      assert.match(c, /HttpOnly/)
      assert.match(c, /Secure/)
      return c.split(';')[0]!
    }
    const request = (c: string, path: string, body?: Record<string, unknown>) =>
      app.inject({
        method: body ? 'POST' : 'GET',
        url: '/api/v1/' + path,
        headers: { cookie: c, 'x-hr-request': '1' },
        payload: body
      })
    const employee = await cookie('e'),
      leader = await cookie('l'),
      hr = await cookie('h'),
      payroll = await cookie('p')
    assert.equal((await request(employee, 'attendance/self')).json().id, 'E')
    assert.deepEqual(
      (await request(leader, 'session/team')).json().map((x: { id: string }) => x.id),
      ['E', 'L']
    )
    assert.equal(
      (await request(leader, 'attendance/record-day?employeeId=E&date=2026-12-01')).statusCode,
      200
    )
    assert.equal(
      (await request(leader, 'attendance/record-day?employeeId=H&date=2026-12-01')).statusCode,
      403
    )
    assert.equal((await request(employee, 'payroll/employees/E/slips')).statusCode, 200)
    assert.equal((await request(employee, 'payroll/employees/L/slips')).statusCode, 403)
    assert.equal((await request(hr, 'payroll/month?month=2026-11')).statusCode, 403)
    assert.equal((await request(payroll, 'payroll/month?month=2026-11')).statusCode, 200)
    assert.deepEqual((await request(payroll, 'session')).json().permissions, ['payroll.view'])
    assert.equal(
      (await request(payroll, 'payroll/export', { rows: [{ id: 'E' }] })).statusCode,
      403
    )
    assert.equal(
      (await request(payroll, 'payroll/export', { rows: [{ id: 'P' }] })).statusCode,
      403
    )
    assert.deepEqual(
      (await request(hr, 'employees')).json().map((e: { id: string }) => e.id),
      ['E', 'L']
    )
    assert.equal((await request(hr, 'employees/P')).statusCode, 403)
    const [f] = await db.query<{ id: number }>(
      "SELECT id FROM employee_attachments WHERE employee_id='E'"
    )
    const attachment = 'employees/E/attachments/' + f!.id
    assert.equal((await request(hr, attachment)).statusCode, 403)
    await db.exec(
      "INSERT INTO employee_access_grants(employee_id,permission,company_id,department_id) VALUES ('H','attachments.read',700,701)"
    )
    assert.equal((await request(hr, attachment)).statusCode, 200)
    await db.exec(
      "DELETE FROM employee_access_grants WHERE employee_id='H' AND permission='attachments.read'"
    )
    assert.equal((await request(hr, attachment)).statusCode, 403)
    await db.exec("UPDATE employees SET team_id=NULL, department_id=702 WHERE id='E'")
    assert.equal(
      (await request(leader, 'attendance/record-day?employeeId=E&date=2026-12-01')).statusCode,
      403
    )
    assert.equal((await request(hr, 'employees/E')).statusCode, 403)
    await db.exec("UPDATE employees SET status='departed' WHERE id='E'")
    assert.equal((await request(employee, 'session')).statusCode, 401)
    assert.equal((await login('e')).statusCode, 401)
    assert.equal((await request(leader, 'session/logout', {})).statusCode, 200)
    assert.equal((await request(leader, 'session')).statusCode, 401)
  } finally {
    await app.close()
    delete process.env.AUTH_MODE
  }
})
