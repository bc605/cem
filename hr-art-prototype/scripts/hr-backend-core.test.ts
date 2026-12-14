import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backendCore, mapEmployee, unitKey, unitNumber } from '../src/api/hr/backend-core.ts'

test('backend organization IDs preserve their entity type and employee mapping stays scoped', () => {
  assert.equal(unitKey('company', 1), 'company:1')
  assert.equal(unitKey('department', 1), 'department:1')
  assert.equal(unitNumber('department:1', 'department'), 1)
  assert.throws(() => unitNumber('company:1', 'department'))
  const person = mapEmployee(
    {
      id: 'T001',
      name: '測試員工',
      companyId: 1,
      departmentId: 2,
      teamId: null,
      supervisorId: null,
      title: '',
      phone: '',
      email: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      hireDate: '2026-10-04',
      probationEndDate: null,
      employmentStage: 'probation',
      status: 'active'
    },
    [
      {
        id: 'department:2',
        code: 'D2',
        name: '測試部門',
        type: 'department',
        parentId: 'company:1',
        status: '啟用',
        order: 2,
        ownerId: '',
        activeFrom: '',
        inactiveFrom: '',
        note: ''
      }
    ]
  )
  assert.equal(person.companyId, 'company:1')
  assert.equal(person.departmentId, 'department:2')
  assert.equal(person.teamId, '')
  assert.equal(person.dept, '測試部門')
  assert.equal(person.employmentStage, '試用')
})

test('backend adapter reads the dedicated proxy and never substitutes mock records', async () => {
  const original = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = async (input) => {
    const url = String(input)
    calls.push(url)
    if (url.endsWith('/companies'))
      return Response.json([{ id: 1, code: 'C', name: '公司', status: 'active' }])
    if (url.endsWith('/departments'))
      return Response.json([{ id: 1, code: 'D', name: '部門', status: 'active', company_id: 1 }])
    return Response.json([{ id: 1, code: 'T', name: '組別', status: 'active', department_id: 1 }])
  }
  try {
    const units = await backendCore.organizations()
    assert.deepEqual(calls, [
      '/hr-backend/api/v1/companies',
      '/hr-backend/api/v1/departments',
      '/hr-backend/api/v1/teams'
    ])
    assert.deepEqual(
      units.map((unit) => unit.id),
      ['company:1', 'department:1', 'team:1']
    )
    assert.equal(units[2]?.parentId, 'department:1')
    globalThis.fetch = async () => {
      throw Error('offline')
    }
    await assert.rejects(backendCore.organizations(), /未使用演示資料代替/)
  } finally {
    globalThis.fetch = original
  }
})
