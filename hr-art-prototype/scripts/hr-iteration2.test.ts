import { seedLegacy as seed } from '../src/mock/hr'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { publish, snapshot } from '../src/api/hr/domain'
import { resolveEmployee, settingStatus, assignmentStatus } from '../src/api/hr/effective-period'
import { hrRepository, cloneRecord } from '../src/api/hr/repository'
import { can, canVisit, exportForRole } from '../src/api/hr/permissions'
import { migrateHrState } from '../src/api/hr/migration'
import { useHrStore } from '../src/store/modules/hr'
import type { Employee, HrState, Setting } from '../src/types/hr'

test('明確制度不以可選資格推論；固定班即使有資格仍阻擋，排班制空資格也不變成固定班', () => {
  const s = seed()
  hrRepository.saveEmployee(s, { ...s.employees[0], workMode: 'fixed', eligible: ['S1'] })
  assert.throws(
    () => hrRepository.addShift(s, { employee: 'A0007', shift: 'S1', date: '2026-09-08' }),
    /固定班/
  )
  hrRepository.saveEmployee(s, { ...s.employees[1], workMode: 'scheduled', eligible: [] })
  assert.equal(resolveEmployee(s, 'A0012', '2026-09-08')!.workMode, 'scheduled')
  assert.throws(
    () => hrRepository.addShift(s, { employee: 'A0012', shift: 'S1', date: '2026-09-08' }),
    /資格/
  )
})
test('新版不自動套用；保存未來套用後，前日／生效當日／失效日解析不同版本', () => {
  const s = seed(),
    before = cloneRecord(s.employees)
  hrRepository.createSetting(s, {
    kind: '班別範本',
    familyId: 'S1',
    name: '日班修訂',
    detail: '新版',
    from: '2026-09-15',
    to: '2026-10-01'
  })
  const setting = s.settings.at(-1)!
  assert.equal(setting.version, 2)
  assert.deepEqual(s.employees, before)
  hrRepository.saveEmployee(s, { ...before[0], shift: setting.id, from: '2026-09-15' })
  assert.equal(resolveEmployee(s, 'A0007', '2026-09-14')!.shift, 'S1')
  assert.equal(resolveEmployee(s, 'A0007', '2026-09-15')!.shift, setting.id)
  assert.equal(
    assignmentStatus(s, resolveEmployee(s, 'A0007', '2026-10-01'), '2026-10-01'),
    '日班修訂：已失效'
  )
  assert.equal(resolveEmployee(s, 'A0018', '2026-09-15')!.shift, 'S1')
})
test('倒序新增及同日起修訂仍以生效日和追加順序解析，個人失效不復活舊版', () => {
  const s = seed(),
    e = cloneRecord(s.employees[0])
  hrRepository.saveEmployee(s, { ...e, title: '十月版', from: '2026-10-01' })
  hrRepository.saveEmployee(s, { ...e, title: '九月中版', from: '2026-09-15' })
  assert.equal(resolveEmployee(s, e.id, '2026-10-02')!.title, '十月版')
  hrRepository.saveEmployee(s, { ...e, title: '九月修訂', from: '2026-09-15', to: '2026-09-20' })
  assert.equal(resolveEmployee(s, e.id, '2026-09-15')!.title, '九月修訂')
  assert.equal(resolveEmployee(s, e.id, '2026-09-20'), undefined)
  assert.equal(resolveEmployee(s, e.id, '2026-08-31'), undefined)
})
test('尚未生效／已失效／已停用及錯誤期間均給具體訊息且不留半成品', () => {
  const s = seed(),
    base = s.employees[0]
  hrRepository.createSetting(s, {
    kind: '班別範本',
    name: '限期班',
    detail: '測試',
    from: '2026-09-10',
    to: '2026-09-20'
  })
  const x = s.settings.at(-1)!,
    count = s.employeeVersions.length
  assert.equal(settingStatus(x, '2026-09-10'), '有效')
  assert.throws(
    () => hrRepository.saveEmployee(s, { ...base, shift: x.id, from: '2026-09-09' }),
    /尚未生效/
  )
  assert.throws(
    () => hrRepository.saveEmployee(s, { ...base, shift: x.id, from: '2026-09-20' }),
    /已失效/
  )
  hrRepository.disableSetting(s, x.id)
  assert.throws(
    () => hrRepository.saveEmployee(s, { ...base, shift: x.id, from: '2026-09-10' }),
    /已停用/
  )
  assert.throws(
    () =>
      hrRepository.createSetting(s, {
        kind: '班別範本',
        name: '錯誤',
        detail: '測試',
        from: '2026-09-20',
        to: '2026-09-10'
      }),
    /失效日必須/
  )
  assert.equal(s.employeeVersions.length, count)
  assert.throws(() => hrRepository.disableSetting(s, 'S1'), /仍有人員/)
})
test('发布驗證使用班表日期的個人制度，而不是最新或展示日期', () => {
  const s = seed()
  hrRepository.addShift(s, { employee: 'A0012', date: '2026-09-08', shift: 'S2' })
  hrRepository.saveEmployee(s, { ...s.employees[1], workMode: 'fixed', from: '2026-10-01' })
  publish(s)
  assert.equal(s.schedule[0].status, '已發布')
})
test('三種角色矩陣和直連拒絕；系統管理員不繼承薪資權限', () => {
  for (const role of ['hr', 'admin'] as const) {
    assert.equal(can(role, 'payroll'), false)
    assert.equal(canVisit(role, '/hr/payroll'), false)
    assert.equal(canVisit(role, '/HR/PAYROLL/'), false)
    assert.equal(canVisit(role, '/hr/payroll/?month=202609'), false)
  }
  assert.equal(canVisit('payroll', '/hr/payroll'), true)
  assert.equal(canVisit('payroll', '/hr/employees'), false)
  assert.equal(can('admin', 'audit'), true)
  assert.equal(can('hr', 'audit'), false)
  assert.equal(can('hr', 'export'), false)
})
test('Pinia 命令同樣拒絕越權；人資保存不能竄改隱藏本薪', () => {
  setActivePinia(createPinia())
  const store = useHrStore()
  const e = cloneRecord(store.state.employees[0])
  assert.throws(() => store.saveEmployee({ ...e, salary: 999999 }), /不可寫入零散/)
  assert.equal(store.state.employees[0].salary, e.salary)
  assert.throws(() => store.settlePayroll(), /無權限/)
  assert.throws(() => store.exportData(), /無權限/)
  store.setRole('payroll')
  assert.throws(() => store.saveEmployee(e), /無權限/)
  assert.throws(() => store.approveAttendance('C1'), /無權限/)
  assert.throws(
    () =>
      store.createSetting({ kind: '班別範本', name: '非法', detail: '測試', from: '2026-09-01' }),
    /無權限/
  )
  store.saveSalary(e.id, 45000, '2026-09-15')
  assert.equal(resolveEmployee(store.state, e.id, '2026-09-14')!.salary, 42000)
  assert.equal(resolveEmployee(store.state, e.id, '2026-09-15')!.salary, 45000)
  store.setRole('admin')
  assert.throws(() => store.saveSalary(e.id, 1, '2026-09-15'), /無權限/)
})
test('匯出採角色允許欄位，管理員不帶薪資，薪資人員不帶完整人事', () => {
  const s = seed()
  assert.throws(() => exportForRole(s, 'hr'), /無權限/)
  const admin = JSON.stringify(exportForRole(s, 'admin')),
    payroll = JSON.stringify(exportForRole(s, 'payroll'))
  assert.equal(admin.includes('42000'), false)
  assert.equal(admin.includes('salary'), false)
  assert.equal(payroll.includes('employees'), false)
  assert.equal(payroll.includes('dept'), false)
})
test('第一輪資料遷移保留修改、原始打卡與薪資快照，且重跑冪等', () => {
  const current = seed()
  hrRepository.saveEmployee(current, {
    ...current.employees[0],
    title: '已修改',
    from: '2026-09-12'
  })
  const raw = current.attendance[0].raw
  current.closed = true
  snapshot(current)
  const payroll = cloneRecord(current.payroll)
  const legacy = cloneRecord(current)
  delete (legacy as Partial<HrState>).schemaVersion
  delete (legacy as Partial<HrState>).employeeVersions
  legacy.employees.forEach((e) => {
    delete (e as Partial<Employee>).workMode
    delete (e as Partial<Employee>).to
  })
  legacy.settings.forEach((x) => {
    delete (x as Partial<Setting>).version
    delete (x as Partial<Setting>).familyId
    delete (x as Partial<Setting>).to
  })
  const migrated = migrateHrState(legacy),
    once = cloneRecord(migrated)
  assert.equal(resolveEmployee(migrated, 'A0007', '2026-09-13')!.title, '已修改')
  assert.equal(resolveEmployee(migrated, 'A0007', '2026-09-11')!.title, 'SEO 專員')
  assert.equal(migrated.attendance[0].raw, raw)
  assert.deepEqual(migrated.payroll, payroll)
  assert.deepEqual(migrateHrState(migrated), once)
})

test('第二版缺少 workMode 時拒絕資料，不再以 eligible 推論', () => {
  const state = seed()
  delete (state.employees[0] as Partial<Employee>).workMode
  assert.throws(() => migrateHrState(state), /不自動推論/)
})
