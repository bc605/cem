import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { buildApp } from '../src/app.js'
import { seedCoreDemo, type ApiRequest } from '../src/seed-core-demo.js'

test('demo seed is complete, auditable, repeatable and does not overwrite edits', async () => {
  process.env.APP_ENV = 'test'
  process.env.DEV_API_TOKEN = 'seed-test-key-at-least-24-characters'
  delete process.env.PGLITE_DIR
  delete process.env.DATABASE_URL
  const db = await openDatabase()
  const app = buildApp(db)
  await migrate(db)
  await app.ready()
  const request: ApiRequest = async (method, path, body) => {
    const response = await app.inject({
      method, url: path,
      headers: { authorization: `Bearer ${process.env.DEV_API_TOKEN}` },
      payload: body
    })
    assert.ok(response.statusCode >= 200 && response.statusCode < 300, response.body)
    return response.json()
  }
  try {
    assert.deepEqual(await seedCoreDemo(request), {
      companies: 1, departments: 2, teams: 2, employees: 4
    })
    assert.deepEqual(await seedCoreDemo(request), {
      companies: 0, departments: 0, teams: 0, employees: 0
    })
    const tree = await request<Array<{ departments: Array<{ teams: unknown[] }> }>>(
      'GET', '/api/v1/organization/tree'
    )
    assert.equal(tree.length, 1)
    assert.equal(tree[0]?.departments.length, 2)
    assert.equal(tree[0]?.departments[0]?.teams.length, 2)
    const people = await request<Array<{ id: string; teamId: number | null; supervisorId: string | null; title: string }>>(
      'GET', '/api/v1/employees'
    )
    assert.equal(people.length, 4)
    assert.equal(people.find(person => person.id === 'DEMO_MGR')?.teamId, null)
    assert.equal(people.find(person => person.id === 'DEMO_SERVICE')?.supervisorId, 'DEMO_MGR')
    assert.equal(people.find(person => person.id === 'DEMO_HR')?.title, '測試人資專員')
    const events = await request<unknown[]>('GET', '/api/v1/audit-events')
    assert.equal(events.length, 9)
    for (const table of ['companies', 'departments', 'teams']) {
      await db.query(`UPDATE ${table} SET name = '人工修改名稱'`)
    }

    const changed = await app.inject({
      method: 'PATCH', url: '/api/v1/employees/DEMO_SERVICE',
      headers: { authorization: `Bearer ${process.env.DEV_API_TOKEN}` },
      payload: { name: '測試客服員（人工修改）', reason: '驗證不覆寫' }
    })
    assert.equal(changed.statusCode, 200, changed.body)
    assert.deepEqual(await seedCoreDemo(request), {
      companies: 0, departments: 0, teams: 0, employees: 0
    })
    const after = await request<{ name: string }>('GET', '/api/v1/employees/DEMO_SERVICE')
    assert.equal(after.name, '測試客服員（人工修改）')
  } finally {
    await app.close()
  }
})
