import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { seed, seedLegacy } from '../src/mock/hr'
import { cloneRecord, hrRepository } from '../src/api/hr/repository'
import {
  groupRepository,
  resolveGroup,
  groupStatus,
  checkAssignment,
  type GroupInput
} from '../src/api/hr/groups'
import { migrateHrState } from '../src/api/hr/migration'
import { resolveEmployee } from '../src/api/hr/effective-period'
import { approve, closeAttendance, snapshot, publish } from '../src/api/hr/domain'
import { accountCommand, accountStatus } from '../src/api/hr/accounts'
import { hrSerializer, hrLoadError } from '../src/api/hr/persistence'
import { useHrStore } from '../src/store/modules/hr'
import { exportForRole } from '../src/api/hr/permissions'
import type { HrState } from '../src/types/hr'
const groupInput = (s: HrState, changes: Partial<GroupInput> = {}): GroupInput => ({
  code: 'NEW',
  name: '新值班群組',
  familyId: '',
  from: '2026-09-01',
  to: '',
  workMode: 'fixed',
  shift: 'S1',
  locations: ['L1'],
  methods: ['M1'],
  rules: [s.settings.find((x) => x.kind === '打卡規則')!.id],
  eligible: [],
  calendarId: s.settings.find((x) => x.kind === '公司行事曆')?.id || '',
  ...changes
})
const create = (s: HrState, changes: Partial<GroupInput> = {}) => {
  const id = groupRepository.createDraft(s, groupInput(s, changes))
  groupRepository.publish(s, id)
  return id
}

test('v2→v3 每人歷史解析、原始/核定出勤、薪資與稽核原樣保留，冪等且錯誤原子不部分遷移', () => {
  const old = seedLegacy()
  hrRepository.saveEmployee(old, {
    ...old.employees[0],
    shift: 'S2',
    from: '2026-09-15',
    to: '2026-10-01'
  })
  approve(old, 'C1')
  approve(old, 'C2')
  closeAttendance(old)
  snapshot(old)
  const before = cloneRecord(old),
    migrated = migrateHrState(old)
  assert.deepEqual(old, before)
  assert.equal(migrated.schemaVersion, 7)
  for (const date of ['2026-09-01', '2026-09-14', '2026-09-15', '2026-09-30', '2026-10-01'])
    for (const e of old.employees) {
      const a = resolveEmployee(old, e.id, date),
        b = resolveEmployee(migrated, e.id, date)
      if (!a) assert.equal(b, a)
      else
        assert.deepEqual(
          Object.fromEntries(Object.keys(a).map((key) => [key, b?.[key as keyof typeof b]])),
          a
        )
    }
  for (const key of [
    'attendance',
    'payroll',
    'assignments',
    'logs',
    'schedule',
    'notices'
  ] as const)
    assert.deepEqual(migrated[key], before[key])
  assert.deepEqual(migrateHrState(migrated), migrated)
  const broken = cloneRecord(old)
  broken.employeeVersions[0].profile.location = 'missing'
  const untouched = cloneRecord(broken)
  assert.throws(() => migrateHrState(broken), /遷移未保存/)
  assert.deepEqual(broken, untouched)
})

test('不同期間不合併；相同組合與期間可共用，過期歷史仍可讀並標記原子失效', () => {
  const old = seedLegacy()
  old.employeeVersions[4].profile.to = '2026-09-20'
  const s = migrateHrState(old)
  assert.notEqual(
    resolveGroup(s, 'A0007', '2026-09-10')!.id,
    resolveGroup(s, 'A0024', '2026-09-10')!.id
  )
  const shared = seed()
  assert.equal(
    resolveGroup(shared, 'A0007', '2026-09-10')!.id,
    resolveGroup(shared, 'A0024', '2026-09-10')!.id
  )
  old.settings.find((x) => x.id === 'L2')!.to = '2026-09-05'
  const expired = migrateHrState(old)
  assert.match(
    groupStatus(expired, resolveGroup(expired, 'A0007', '2026-09-10'), '2026-09-10'),
    /已失效/
  )
})

test('群組草稿發布、同系列無期限版本並存，新版不自動套用，原子改版不改群組', () => {
  const s = seed(),
    prior = cloneRecord(s.groupAssignments)
  const id = create(s),
    g = s.groups.find((g) => g.id === id)!
  const id2 = create(s, { code: g.code, familyId: g.familyId, name: '第二版', from: '2026-09-15' })
  assert.equal(s.groups.find((g) => g.id === id2)!.version, 2)
  assert.deepEqual(s.groupAssignments, prior)
  const saved = cloneRecord(g)
  hrRepository.createSetting(s, {
    kind: '班別範本',
    familyId: 'S1',
    name: '原子新版',
    detail: '新規則',
    from: '2026-09-01'
  })
  assert.deepEqual(g, saved)
  assert.throws(() => groupRepository.publish(s, id), /只有草稿/)
  assert.throws(() => groupRepository.createDraft(s, groupInput(s, { name: '' })), /必填/)
})

test('未來換版一次保存：前日舊版、當日新版、到期無指派，失敗完全不變', () => {
  const s = seed(),
    old = resolveGroup(s, 'A0007', '2026-09-14')!.id
  const id = create(s, { from: '2026-09-15', to: '2026-10-01' })
  const input = { employeeId: 'A0007', groupId: id, from: '2026-09-15', to: '2026-10-01' }
  assert.throws(() => groupRepository.assign(s, input), /重疊/)
  let before = cloneRecord(s)
  assert.throws(() => groupRepository.replaceAssignment(s, { ...input, to: '' }, '改版'), /超出/)
  assert.deepEqual(s, before)
  groupRepository.replaceAssignment(s, input, '預約改版')
  assert.equal(resolveGroup(s, 'A0007', '2026-09-14')!.id, old)
  assert.equal(resolveGroup(s, 'A0007', '2026-09-15')!.id, id)
  assert.equal(resolveGroup(s, 'A0007', '2026-10-01'), undefined)
  assert.equal(resolveEmployee(s, 'A0007', '2026-10-01')!.shift, '')
  assert.equal(s.assignmentEnds[0].reason, '預約改版')
  assert.equal(s.groupAssignments[0].to, '') // Immutable before value retained.
  before = cloneRecord(s)
  assert.throws(() => groupRepository.replaceAssignment(s, input, '重複'), /舊指派|重疊/)
  assert.deepEqual(s, before)
})

test('指派檢查草稿、尚未生效、已失效、已停用與原子期間涵蓋，不留下半成品', () => {
  const s = seed(),
    id = groupRepository.createDraft(s, groupInput(s, { from: '2026-09-15', to: '2026-10-01' }))
  const a = { employeeId: 'A0007', groupId: id, from: '2026-09-15', to: '2026-10-01' }
  assert.throws(() => checkAssignment(s, a), /尚未發布/)
  groupRepository.publish(s, id)
  assert.throws(() => checkAssignment(s, { ...a, from: '2026-09-14' }), /尚未生效/)
  assert.throws(() => checkAssignment(s, { ...a, from: '2026-10-01', to: '' }), /已失效/)
  groupRepository.disable(s, id, '2026-09-07')
  assert.throws(() => checkAssignment(s, a), /已停用/)
  hrRepository.createSetting(s, {
    kind: '打卡規則',
    name: '限期原子',
    detail: '測試',
    from: '2026-09-01',
    to: '2026-09-20'
  })
  const before = cloneRecord(s)
  assert.throws(
    () => create(s, { code: 'LIMIT', rules: [s.settings.at(-1)!.id], to: '2026-10-01' }),
    /未涵蓋/
  )
  assert.deepEqual(s, before)
})

test('全新原子被草稿或已指派群組引用後，停用拒絕且不變更；未來指派同樣阻擋群組停用', () => {
  const s = seed()
  hrRepository.createSetting(s, {
    kind: '打卡規則',
    name: '全新規則',
    detail: '新原子',
    from: '2026-09-01'
  })
  const atom = s.settings.at(-1)!.id,
    id = groupRepository.createDraft(s, groupInput(s, { rules: [atom] }))
  let before = cloneRecord(s)
  assert.throws(() => hrRepository.disableSetting(s, atom), /群組草稿或已發布/)
  assert.deepEqual(s, before)
  groupRepository.publish(s, id)
  groupRepository.replaceAssignment(
    s,
    { employeeId: 'A0007', groupId: id, from: '2026-09-15', to: '' },
    '測試'
  )
  before = cloneRecord(s)
  assert.throws(() => hrRepository.disableSetting(s, atom), /群組草稿或已發布/)
  assert.throws(() => groupRepository.disable(s, id, '2026-09-07'), /未來 1/)
  assert.deepEqual(s, before)
})

test('v3 人員禁止零散綁定；薪資新版本不影響群組，排班依工作日期與固定制度拒絕', () => {
  setActivePinia(createPinia())
  const store = useHrStore(),
    s = store.state,
    e = s.employees[0]
  assert.throws(() => store.saveEmployee(e), /不可寫入零散/)
  assert.throws(() => hrRepository.saveEmployee(s, e), /不可新增零散/)
  store.saveEmployee({
    id: e.id,
    name: e.name,
    dept: e.dept,
    title: '新版職稱',
    status: e.status,
    from: '2026-09-10',
    to: '',
    companyId: e.companyId,
    departmentId: e.departmentId,
    teamId: e.teamId,
    phone: e.phone,
    email: e.email,
    emergencyContact: e.emergencyContact,
    hireDate: e.hireDate,
    supervisorId: e.supervisorId,
    updatedAt: '2026-09-10'
  })
  const assignments = cloneRecord(s.groupAssignments)
  store.setRole('payroll')
  store.saveSalary(e.id, 46000, '2026-09-12')
  assert.deepEqual(s.groupAssignments, assignments)
  assert.throws(
    () => hrRepository.addShift(s, { employee: e.id, date: '2026-09-08', shift: 'S1' }),
    /固定班/
  )
  hrRepository.addShift(s, { employee: 'A0012', date: '2026-09-08', shift: 'S2' })
  const id = create(s, { from: '2026-09-15' })
  groupRepository.replaceAssignment(
    s,
    { employeeId: 'A0012', groupId: id, from: '2026-09-15', to: '' },
    '改固定班'
  )
  publish(s)
  assert.equal(s.schedule[0].status, '已發布')
  assert.throws(
    () => hrRepository.addShift(s, { employee: 'A0012', date: '2026-09-16', shift: 'S2' }),
    /固定班/
  )
})

test('v3 補卡、月結、班表、薪資快照在換版及調薪後保留', () => {
  setActivePinia(createPinia())
  const store = useHrStore(),
    s = store.state
  const raw = cloneRecord(s.attendance)
  assert.throws(() => store.settlePayroll(), /無權限/)
  store.approveAttendance('C1')
  store.approveAttendance('C2')
  store.closeMonth()
  store.setRole('payroll')
  store.settlePayroll()
  const saved = cloneRecord(s.payroll)
  store.saveSalary('A0007', 70000, '2026-09-15')
  assert.deepEqual(s.payroll, saved)
  store.setRole('hr')
  const id = store.createGroup(groupInput(s, { from: '2026-09-15' }))
  store.publishGroup(id)
  store.replaceGroup({ employeeId: 'A0007', groupId: id, from: '2026-09-15', to: '' }, '快照測試')
  assert.deepEqual(s.payroll, saved)
  assert.deepEqual(
    s.attendance.map((x) => x.raw),
    raw.map((x) => x.raw)
  )
})

test('帳號五狀態與完整合法／非法轉換、重複、確認和原因；重設不能繞過鎖定或停用', () => {
  const s = seed(),
    id = 'A0007',
    act = (action: Parameters<typeof accountCommand>[3], reason = '', confirmed = false) =>
      accountCommand(s, 'admin', id, action, reason, confirmed)
  s.accounts = []
  s.accountAudit = []
  assert.equal(accountStatus(s, id), '未建立')
  act('建立')
  const accountId = s.accounts[0].id
  assert.throws(() => act('建立'), /不可重複/)
  assert.equal(s.accounts.length, 1)
  assert.throws(() => act('重設', '測試', true), /不可重設/)
  act('啟用')
  act('模擬登入')
  assert.ok(s.accounts[0].lastLogin)
  act('模擬鎖定')
  assert.equal(accountStatus(s, id), '鎖定')
  assert.throws(() => act('模擬登入'), /管理者解鎖/)
  assert.throws(() => act('重設', '測試', true), /不可重設/)
  assert.throws(() => act('解鎖', '', true), /原因/)
  act('解鎖', '身分確認', true)
  act('重設', '員工申請', true)
  assert.equal(accountStatus(s, id), '啟用')
  assert.ok(s.accounts[0].lastReset)
  act('停用', '離開測試', true)
  assert.throws(() => act('模擬登入'), /不可模擬登入/)
  assert.throws(() => act('重設', '測試', true), /不可重設/)
  act('重新啟用')
  assert.equal(accountStatus(s, id), '待啟用')
  act('啟用')
  assert.equal(s.accounts[0].id, accountId)
  assert.ok(
    s.accountAudit.every(
      (a) =>
        a.at &&
        a.actor === 'admin' &&
        a.employeeId === id &&
        a.before &&
        a.after &&
        a.reason &&
        a.outcome
    )
  )
  assert.equal(JSON.stringify(s.accounts).includes('password'), false)
})

test('帳號寫入只有管理員；人資／薪資拒絕且不異動，管理員仍無薪資與匯出薪資', () => {
  setActivePinia(createPinia())
  const store = useHrStore()
  store.state.accounts = []
  store.state.accountAudit = []
  for (const role of ['hr', 'payroll'] as const) {
    store.setRole(role)
    const before = cloneRecord(store.state)
    assert.throws(() => store.manageAccount('A0007', '建立'), /無權限/)
    assert.deepEqual(store.state, before)
  }
  store.setRole('admin')
  store.manageAccount('A0007', '建立')
  assert.throws(() => store.saveSalary('A0007', 1, '2026-09-01'), /無權限/)
  assert.equal(JSON.stringify(exportForRole(store.state, 'admin')).includes('42000'), false)
})

test('v3 缺陣列與壞引用拒絕；serializer 失敗鎖住保存，不能用 seed 覆寫來源', () => {
  const source = seed()
  const broken = cloneRecord(source)
  delete (broken as Partial<HrState>).assignmentEnds
  const raw = JSON.stringify({ state: broken })
  assert.throws(() => hrSerializer.deserialize(raw), /assignmentEnds/)
  assert.ok(hrLoadError.value)
  assert.throws(() => hrSerializer.serialize({ state: seed() }), /未覆寫/)
  assert.equal(JSON.stringify({ state: broken }), raw)
  const valid = hrSerializer.deserialize(JSON.stringify({ state: source }))
  assert.equal(valid.state.schemaVersion, 7)
  assert.equal(hrLoadError.value, '')
  for (const key of ['accountAudit', 'accounts', 'groupAssignments'] as const) {
    const bad = cloneRecord(source)
    delete (bad as Partial<HrState>)[key]
    assert.throws(() => migrateHrState(bad), /結構不完整/)
  }
})

test('一般人資可停用未引用原子，群組引用阻擋須來自引用檢查而非薪資誤判', () => {
  setActivePinia(createPinia())
  const store = useHrStore()
  store.createSetting({ kind: '打卡規則', name: '未引用', detail: '測試', from: '2026-09-01' })
  const unused = store.state.settings.at(-1)!.id
  store.disableSetting(unused)
  assert.equal(store.state.settings.at(-1)!.active, false)
  const id = store.state.settings.find((s) => s.kind === '打卡規則' && s.active)!.id
  assert.throws(() => store.disableSetting(id), /群組草稿或已發布/)
})
