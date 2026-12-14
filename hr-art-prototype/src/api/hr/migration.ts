import { validatePeriod } from './effective-period'
import type { Employee, HrState } from '@/types/hr'
import { cloneRecord } from './clone'
import { validateWorkdayStorage } from './workdays'
import { ensureProto11Compatibility, migrateProto11 } from './proto11'

/** One-time v1 compatibility only; v2 operations always require explicit workMode. */
function migrateV1(state: HrState): HrState {
  if (state.schemaVersion === 2) {
    if (state.employees.some((e) => !['fixed', 'scheduled'].includes(e.workMode)))
      throw Error('第二版資料缺少明確工作制度，請檢查資料；不自動推論')
    return state
  }
  for (const setting of state.settings) {
    setting.familyId ??= setting.id
    setting.version ??= 1
    setting.to ??= ''
  }
  const normalize = (e: Employee) => {
    e.workMode ??= e.eligible.length ? 'scheduled' : 'fixed'
    e.to ??= ''
    return e
  }
  state.employees.forEach(normalize)
  state.assignments.forEach((a) => {
    normalize(a.before)
    normalize(a.after)
  })
  {
    state.employeeVersions = []
    for (const e of state.employees) {
      const history = state.assignments.filter((a) => a.employee === e.id)
      const initial = history[0]?.before || e
      state.employeeVersions.push({
        id: 'migrated-' + e.id,
        employeeId: e.id,
        recordedAt: history[0]?.at || '2026-09-01T00:00:00Z',
        profile: cloneRecord(initial)
      })
      history.forEach((a, i) =>
        state.employeeVersions.push({
          id: `migrated-${e.id}-${i}`,
          employeeId: e.id,
          recordedAt: a.at,
          profile: cloneRecord(a.after)
        })
      )
    }
    state.schemaVersion = 2
  }
  return state
}

/** Clone first: any invalid legacy reference aborts without changing the source or persistence. */
function migrateGroups(input: HrState): HrState {
  if (!input || !Array.isArray(input.employees) || !Array.isArray(input.settings))
    throw Error('來源資料格式無效')
  if (input.schemaVersion >= 3) {
    for (const key of [
      'groups',
      'groupAssignments',
      'assignmentEnds',
      'accounts',
      'accountAudit',
      'employeeVersions',
      'assignments',
      'attendance',
      'schedule',
      'payroll',
      'logs',
      'notices'
    ] as const) {
      if (!Array.isArray(input[key]))
        throw Error(`第三版 ${key} 結構不完整；原資料未修改，請還原備份`)
    }
    const unique = (values: string[]) =>
      values.every((v) => typeof v === 'string' && !!v) && new Set(values).size === values.length
    if (
      !unique(input.groups.map((g) => g.id)) ||
      !unique(input.groupAssignments.map((a) => a.id)) ||
      !unique(input.accounts.map((a) => a.employeeId)) ||
      !unique(input.accounts.map((a) => a.id))
    )
      throw Error('第三版識別重複或無效')
    for (const g of input.groups) {
      validatePeriod(g.from, g.to)
      if (
        !['fixed', 'scheduled'].includes(g.workMode) ||
        !['draft', 'published'].includes(g.status) ||
        !Array.isArray(g.locations) ||
        !Array.isArray(g.methods) ||
        !Array.isArray(g.rules) ||
        !Array.isArray(g.eligible)
      )
        throw Error('第三版群組欄位不完整')
      if (
        ![g.shift, ...g.locations, ...g.methods, ...g.rules, ...g.eligible].every((id) =>
          input.settings.some((s) => s.id === id)
        )
      )
        throw Error('第三版群組引用不存在')
    }
    for (const a of input.groupAssignments) {
      validatePeriod(a.from, a.to)
      if (
        !input.groups.some((g) => g.id === a.groupId) ||
        !input.employees.some((e) => e.id === a.employeeId)
      )
        throw Error('第三版指派引用不存在')
    }
    if (!unique(input.assignmentEnds.map((x) => x.assignmentId)))
      throw Error('第三版指派結束事件重複')
    for (const end of input.assignmentEnds) {
      const a = input.groupAssignments.find((a) => a.id === end.assignmentId)
      if (!a || !end.to || !end.reason) throw Error('第三版指派結束事件不完整')
      validatePeriod(a.from, end.to)
    }
    for (const a of input.accounts) {
      if (
        !input.employees.some((e) => e.id === a.employeeId) ||
        !['待啟用', '啟用', '鎖定', '停用'].includes(a.status)
      )
        throw Error('第三版帳號關聯或狀態無效')
    }
    return input
  }
  const state = migrateV1(cloneRecord(input))
  state.groups = []
  state.groupAssignments = []
  state.assignmentEnds = []
  state.accounts = []
  state.accountAudit = []
  // v2 had no ClockRule atom: explicit migration placeholder, no inferred attendance policy.
  const ruleId = 'migration-clock-rule-v1'
  if (!state.settings.some((s) => s.id === ruleId))
    state.settings.push({
      id: ruleId,
      familyId: ruleId,
      version: 1,
      kind: '打卡規則',
      name: '舊資料打卡規則（待補齊）',
      detail: '僅遷移佔位；沿用既有補卡示範，不新增打卡政策',
      from: '1900-01-01',
      to: '',
      active: true
    })
  const shared = new Map<string, string>()
  for (const person of state.employees) {
    const versions = state.employeeVersions.filter((v) => v.employeeId === person.id)
    const latest = new Map<string, Employee>()
    for (const v of versions) latest.set(v.profile.from, v.profile)
    const profiles = [...latest.values()].sort((a, b) => a.from.localeCompare(b.from))
    profiles.forEach((e, i) => {
      if (!['fixed', 'scheduled'].includes(e.workMode))
        throw Error('歷史工作制度不明；遷移未保存，請修復資料')
      validatePeriod(e.from, e.to)
      for (const [id, kind] of [
        [e.shift, '班別範本'],
        [e.location, '打卡地點'],
        [e.method, '打卡方式'],
        ...e.eligible.map((id) => [id, '班別範本'])
      ]) {
        if (!state.settings.some((s) => s.id === id && s.kind === kind))
          throw Error(`原子引用 ${id} 不存在；遷移未保存，請修復來源資料`)
      }
      const next = profiles[i + 1]?.from || ''
      const to = e.to && next ? (e.to < next ? e.to : next) : e.to || next
      const key = JSON.stringify([
        e.workMode,
        e.shift,
        e.location,
        e.method,
        [...e.eligible].sort(),
        e.from,
        to
      ])
      let groupId = shared.get(key)
      if (!groupId) {
        groupId = `migrated-group-${state.groups.length + 1}`
        shared.set(key, groupId)
        state.groups.push({
          id: groupId,
          code: `MIG-${state.groups.length + 1}`,
          name: `遷移出勤群組 ${state.groups.length + 1}`,
          familyId: groupId,
          version: 1,
          from: e.from,
          to,
          workMode: e.workMode,
          shift: e.shift,
          locations: [e.location],
          methods: [e.method],
          rules: [ruleId],
          eligible: [...e.eligible],
          active: true,
          status: 'published',
          migrated: true
        })
      }
      state.groupAssignments.push({
        id: `migrated-assignment-${person.id}-${i}`,
        employeeId: person.id,
        groupId,
        from: e.from,
        to,
        at: '2026-09-01T00:00:00Z'
      })
    })
  }
  state.schemaVersion = 3
  return state
}

/** v4 adds workday storage without guessing old prose or altering v3 history. */
export function migrateHrState(input: HrState): HrState {
  if (!input || ![undefined, 1, 2, 3, 4, 5, 6, 7].includes(input.schemaVersion))
    throw Error('不支援的資料版本；原資料未修改，請使用對應版本或修復來源')
  const compatible = cloneRecord(input)
  // Repair the single invalid prototype-only history range emitted by an early PROTO-011 build.
  const generatedHistory = compatible.groups?.find((group) => group.id === 'G-HISTORY')
  if (generatedHistory && generatedHistory.to && generatedHistory.to <= generatedHistory.from)
    generatedHistory.from = '2026-01-01'
  const state = migrateGroups(compatible)
  if (state.schemaVersion >= 4) {
    for (const key of ['expectedWorkdays', 'workdayRevisions', 'workdayClosedPeriods'] as const) {
      if (!Array.isArray(state[key])) throw Error(`第四版 ${key} 結構不完整；原資料未修改`)
    }
    validateWorkdayStorage(state)
    if (state.schemaVersion === 6 || state.schemaVersion === 7)
      return ensureProto11Compatibility(state)
    if (state.schemaVersion === 5) return migrateProto11(validateV5(state))
  } else {
    if (state.expectedWorkdays?.length || state.workdayRevisions?.length)
      throw Error('舊版包含未識別工作日資料；拒絕清空，請修復來源版本')
    state.expectedWorkdays = []
    state.workdayRevisions = []
    state.workdayClosedPeriods = state.closed
      ? [{ from: '2026-09-01', to: '2026-10-01', source: '既有2026年9月示範月結' }]
      : []
  }
  return migrateProto11(migrateV5(state))
}

function migrateV5(state: HrState): HrState {
  state.organizations = [
    {
      id: 'C-HG',
      code: 'HG',
      name: '和光數位有限公司',
      type: 'company',
      parentId: '',
      status: '啟用',
      order: 10,
      ownerId: 'A0018',
      activeFrom: '2020-01-01',
      inactiveFrom: '',
      note: '台灣營運主體'
    },
    {
      id: 'C-CS',
      code: 'CS',
      name: '晨星顧問有限公司',
      type: 'company',
      parentId: '',
      status: '啟用',
      order: 20,
      ownerId: '',
      activeFrom: '2024-01-01',
      inactiveFrom: '',
      note: '顧問服務事業'
    },
    {
      id: 'D-MKT',
      code: 'MKT',
      name: '行銷部',
      type: 'department',
      parentId: 'C-HG',
      status: '啟用',
      order: 10,
      ownerId: 'A0007',
      activeFrom: '2020-01-01',
      inactiveFrom: '',
      note: ''
    },
    {
      id: 'D-CS',
      code: 'CSD',
      name: '客服部',
      type: 'department',
      parentId: 'C-HG',
      status: '啟用',
      order: 20,
      ownerId: 'A0012',
      activeFrom: '2020-01-01',
      inactiveFrom: '',
      note: ''
    },
    {
      id: 'D-ADM',
      code: 'ADM',
      name: '行政部',
      type: 'department',
      parentId: 'C-CS',
      status: '啟用',
      order: 10,
      ownerId: 'A0018',
      activeFrom: '2024-01-01',
      inactiveFrom: '',
      note: ''
    },
    {
      id: 'D-PRD',
      code: 'PRD',
      name: '產品部',
      type: 'department',
      parentId: 'C-CS',
      status: '啟用',
      order: 20,
      ownerId: 'A0024',
      activeFrom: '2024-01-01',
      inactiveFrom: '',
      note: ''
    },
    {
      id: 'T-SEO',
      code: 'SEO',
      name: '成長內容組',
      type: 'team',
      parentId: 'D-MKT',
      status: '啟用',
      order: 10,
      ownerId: 'A0007',
      activeFrom: '2025-01-01',
      inactiveFrom: '',
      note: ''
    },
    {
      id: 'T-CS1',
      code: 'CS1',
      name: '客戶成功一組',
      type: 'team',
      parentId: 'D-CS',
      status: '啟用',
      order: 10,
      ownerId: 'A0012',
      activeFrom: '2025-01-01',
      inactiveFrom: '',
      note: ''
    },
    {
      id: 'T-OLD',
      code: 'OLD',
      name: '舊專案組',
      type: 'team',
      parentId: 'D-PRD',
      status: '停用',
      order: 90,
      ownerId: '',
      activeFrom: '2024-01-01',
      inactiveFrom: '2026-08-31',
      note: '停用示範：保留歷史，不直接刪除'
    }
  ]
  const mapping: Record<string, [string, string, string]> = {
    行銷部: ['C-HG', 'D-MKT', 'T-SEO'],
    客服部: ['C-HG', 'D-CS', 'T-CS1'],
    行政部: ['C-CS', 'D-ADM', ''],
    產品部: ['C-CS', 'D-PRD', '']
  }
  for (const employee of state.employees) normalizeEmployee(employee, mapping)
  for (const version of state.employeeVersions) normalizeEmployee(version.profile, mapping)
  state.employmentEvents = state.employees.map((employee) => ({
    id: `hire-${employee.id}`,
    employeeId: employee.id,
    type: '到職',
    effectiveDate: employee.hireDate,
    reason: '初始到職資料',
    actor: '系統遷移',
    companyId: employee.companyId,
    departmentId: employee.departmentId,
    teamId: employee.teamId,
    recordedAt: '2026-09-01T00:00:00Z'
  }))
  state.employmentEvents.push({
    id: 'transfer-A0018',
    employeeId: 'A0018',
    type: '調動',
    effectiveDate: '2026-09-01',
    reason: '支援晨星營運行政',
    actor: '王人資',
    companyId: 'C-CS',
    departmentId: 'D-ADM',
    teamId: '',
    recordedAt: '2026-09-01T09:30:00Z'
  })
  const demoAccounts = [
    {
      id: 'account-A0007',
      employeeId: 'A0007',
      identifier: 'A0007',
      status: '啟用',
      createdAt: '2026-09-01T08:00:00Z',
      lastLogin: '2026-09-14T08:30:00Z',
      lastReset: '2026-09-10T09:00:00Z'
    },
    {
      id: 'account-A0012',
      employeeId: 'A0012',
      identifier: 'A0012',
      status: '待啟用',
      createdAt: '2026-09-12T08:00:00Z',
      lastLogin: '',
      lastReset: ''
    },
    {
      id: 'account-A0021',
      employeeId: 'A0021',
      identifier: 'A0021',
      status: '停用',
      createdAt: '2026-09-01T08:00:00Z',
      lastLogin: '2026-09-02T08:00:00Z',
      lastReset: ''
    }
  ] as const
  for (const account of demoAccounts) {
    if (!state.accounts.some((item) => item.employeeId === account.employeeId))
      state.accounts.push({ ...account })
  }
  if (!state.accountAudit.some((item) => item.employeeId === 'A0007' && item.action === '重設'))
    state.accountAudit.push({
      at: '2026-09-10T09:00:00Z',
      actor: '系統管理員',
      employeeId: 'A0007',
      action: '重設',
      before: '啟用',
      after: '啟用',
      reason: '使用者回報無法登入',
      outcome: '成功'
    })
  state.schemaVersion = 5
  return validateV5(state)
}

function normalizeEmployee(employee: Employee, mapping: Record<string, [string, string, string]>) {
  const [companyId, departmentId, teamId] = mapping[employee.dept] || ['C-HG', 'D-MKT', '']
  employee.companyId ||= companyId
  employee.departmentId ||= departmentId
  employee.teamId ??= teamId
  employee.phone ||= '0912-000-' + employee.id.slice(-3)
  employee.email ||= employee.id.toLowerCase() + '@example.test'
  employee.emergencyContact ||= '測試聯絡人 0900-000-000'
  employee.hireDate ||= employee.from
  employee.supervisorId ||= ''
  employee.updatedAt ||= '2026-09-14'
}

function validateV5(state: HrState): HrState {
  if (!Array.isArray(state.organizations) || !Array.isArray(state.employmentEvents))
    throw Error('第五版組織或任職異動資料不完整')
  if (new Set(state.organizations.map((unit) => unit.code)).size !== state.organizations.length)
    throw Error('第五版組織代碼重複')
  ensureV5DemoAccounts(state)
  return state
}

function ensureV5DemoAccounts(state: HrState) {
  const demo = [
    {
      id: 'account-A0007',
      employeeId: 'A0007',
      identifier: 'A0007',
      status: '啟用' as const,
      createdAt: '2026-09-01T08:00:00Z',
      lastLogin: '2026-09-14T08:30:00Z',
      lastReset: '2026-09-10T09:00:00Z'
    },
    {
      id: 'account-A0012',
      employeeId: 'A0012',
      identifier: 'A0012',
      status: '待啟用' as const,
      createdAt: '2026-09-12T08:00:00Z',
      lastLogin: '',
      lastReset: ''
    },
    {
      id: 'account-A0021',
      employeeId: 'A0021',
      identifier: 'A0021',
      status: '停用' as const,
      createdAt: '2026-09-01T08:00:00Z',
      lastLogin: '2026-09-02T08:00:00Z',
      lastReset: ''
    }
  ]
  for (const account of demo)
    if (!state.accounts.some((item) => item.employeeId === account.employeeId))
      state.accounts.push(account)
  if (!state.accountAudit.some((item) => item.employeeId === 'A0007' && item.action === '重設'))
    state.accountAudit.push({
      at: '2026-09-10T09:00:00Z',
      actor: '系統管理員',
      employeeId: 'A0007',
      action: '重設',
      before: '啟用',
      after: '啟用',
      reason: '使用者回報無法登入',
      outcome: '成功'
    })
}
