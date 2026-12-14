import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backendCore } from '../src/api/hr/backend-core'
import { openDatabase } from '../../backend/src/db'
import { buildApp } from '../../backend/src/app'
import { migrate } from '../../backend/src/migrate'

test('Vue adapter validates the actual Fastify organization, employee and position responses', async () => {
  process.env.APP_ENV = 'test'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  process.env.DEV_API_TOKEN = 'disposable-contract-test-token'
  const db = await openDatabase()
  const app = buildApp(db)
  const original = globalThis.fetch
  const headers = { authorization: 'Bearer ' + process.env.DEV_API_TOKEN }
  try {
    await migrate(db)
    globalThis.fetch = async (url, init) => {
      const response = await app.inject({
        url: String(url).replace(/^\/hr-backend/, ''),
        method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'PATCH',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: init?.body as string | undefined
      })
      return new Response(response.body, { status: response.statusCode })
    }
    async function create(path: string, payload: Record<string, unknown>) {
      const result = await app.inject({ method: 'POST', url: '/api/v1/' + path, headers, payload })
      assert.equal(result.statusCode, 201, result.body)
      return result.json()
    }
    const company = await create('companies', { name: '公司' })
    const dept = await create('departments', { name: '部門', companyId: company.id })
    await create('teams', { name: '組別', departmentId: dept.id })
    const units = await backendCore.organizations()
    assert.deepEqual(
      units.map((unit) => unit.parentId),
      ['', units[0].id, units[1].id]
    )
    const position = await backendCore.createPosition({ name: '測試職稱' })
    assert.deepEqual(await backendCore.positions(), [position])
    await create('employees', {
      id: 'TEST',
      companyId: company.id,
      departmentId: dept.id,
      name: '員工',
      nickname: '小安',
      email: 'Test@example.invalid',
      hireDate: '2026-01-01'
    })
    const person = await backendCore.employee('TEST')
    const { nationalId, birthday, ...listed } = person
    assert.equal(nationalId, '')
    assert.equal(birthday, null)
    assert.equal(person.nickname, '小安')
    assert.equal(person.email, 'test@example.invalid')
    assert.deepEqual(await backendCore.employees(), [listed])
    await backendCore.updateEmployee('TEST', {
      nationalId: 'TEST123', messenger:'測試帳號',
      birthday: '1999-01-01',
      reason: '建檔'
    })
    assert.equal((await backendCore.employee('TEST')).birthday, '1999-01-01')
    assert.equal((await backendCore.employees())[0].nationalId, undefined)
    const [entry] = await backendCore.directory()
    assert.equal(entry.nationalId,'••••T123')
    assert.equal(entry.birthday,'1999-01-01')
    assert.equal(entry.messenger,'測試帳號')
    const base = '/api/v1/employees/TEST'
    const compensation = {
      payment: '薪轉',
      bank: '元大商業銀行',
      account: '00001',
      regularSalary: 54000,
      bracket: '測試級距'
    }
    const savedPay = await app.inject({
      method: 'PUT',
      url: base + '/compensation',
      headers,
      payload: compensation
    })
    assert.equal(savedPay.statusCode, 200, savedPay.body)
    assert.deepEqual(
      (await app.inject({ url: base + '/compensation', headers })).json(),
      compensation
    )
    const document = { filename: 'test.txt', content: Buffer.from('test').toString('base64') }
    const attachment = await app.inject({
      method: 'POST',
      url: base + '/attachments',
      headers,
      payload: document
    })
    assert.equal(attachment.statusCode, 201, attachment.body)
    assert.deepEqual(
      (await app.inject({ url: base + '/attachments/' + attachment.json().id, headers })).json(),
      document
    )
    assert.equal(
      (await backendCore.updateEmployee('TEST', { title: position.name, reason: '契約驗證' }))
        .title,
      position.name
    )
    assert.equal((await backendCore.positions())[0].employeeCount, 1)
    const renamed = await backendCore.updatePosition(position.id, {
      name: '新職稱',
      reason: '改名'
    })
    assert.equal(renamed.employeeCount, 1)
    assert.equal((await backendCore.employee('TEST')).title, renamed.name)
    assert.equal(renamed.code, position.code)
    const disabled = await backendCore.updatePosition(position.id, {
      status: 'inactive',
      reason: '停用'
    })
    assert.equal(disabled.status, 'inactive')
    assert.deepEqual(await backendCore.positions(), [disabled])
    globalThis.fetch = async () => Response.json([{ id: 1, name: '缺少代碼' }])
    await assert.rejects(backendCore.positions(), /回應格式不符/)
  } finally {
    globalThis.fetch = original
    await app.close()
  }
})
