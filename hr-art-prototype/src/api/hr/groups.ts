import type { AttendanceGroup, GroupAssignment, HrState, PersonInput, Employee } from '@/types/hr'
import { cloneRecord } from './clone'
import {
  isDate,
  requireSetting,
  resolveEmployee,
  validatePeriod,
  settingStatus
} from './effective-period'
import { validateEmergencyContact, validateShiftPolicy } from './proto11'

export type GroupInput = Omit<AttendanceGroup, 'id' | 'version' | 'active' | 'status' | 'migrated'>
export type WorkModeDrafts = {
  fixed: { weeklyRestDays: number[]; twoDayWeekend: boolean }
  scheduled: { eligible: string[]; minimumMonthlyRestDays: number }
}

export function createWorkModeDrafts(input: GroupInput): WorkModeDrafts {
  return {
    fixed: {
      weeklyRestDays:
        input.workMode === 'fixed' && input.weeklyRestDays?.length
          ? [...input.weeklyRestDays]
          : [0, 6],
      twoDayWeekend: input.workMode === 'fixed' ? (input.twoDayWeekend ?? true) : true
    },
    scheduled: {
      eligible: input.workMode === 'scheduled' ? [...input.eligible] : [],
      minimumMonthlyRestDays:
        input.workMode === 'scheduled' ? (input.minimumMonthlyRestDays ?? 8) : 8
    }
  }
}

export function switchGroupWorkMode(
  input: GroupInput,
  drafts: WorkModeDrafts,
  previous: AttendanceGroup['workMode'],
  next: AttendanceGroup['workMode']
) {
  if (previous === 'fixed') {
    drafts.fixed = {
      weeklyRestDays: [...(input.weeklyRestDays || [])],
      twoDayWeekend: input.twoDayWeekend ?? true
    }
  } else {
    drafts.scheduled = {
      eligible: [...input.eligible],
      minimumMonthlyRestDays: input.minimumMonthlyRestDays ?? 8
    }
  }

  input.workMode = next
  if (next === 'fixed') {
    input.weeklyRestDays = [...drafts.fixed.weeklyRestDays]
    input.twoDayWeekend = drafts.fixed.twoDayWeekend
    input.allowRestDaySchedule = false
    input.minimumMonthlyRestDays = 0
    input.eligible = []
  } else {
    input.weeklyRestDays = []
    input.twoDayWeekend = false
    input.allowRestDaySchedule = true
    input.minimumMonthlyRestDays = drafts.scheduled.minimumMonthlyRestDays
    input.eligible = [...drafts.scheduled.eligible]
  }
}

export function normalizeGroupInput(input: GroupInput): GroupInput {
  const normalized = cloneRecord(input)
  if (normalized.workMode === 'fixed') {
    normalized.allowRestDaySchedule = false
    normalized.minimumMonthlyRestDays = 0
    normalized.eligible = []
  } else {
    normalized.weeklyRestDays = []
    normalized.twoDayWeekend = false
    normalized.allowRestDaySchedule = true
  }
  return normalized
}
export const endOf = (state: HrState, a: GroupAssignment) =>
  state.assignmentEnds.find((x) => x.assignmentId === a.id)?.to || a.to
export const overlaps = (af: string, at: string, bf: string, bt: string) =>
  af < (bt || '9999-12-31') && bf < (at || '9999-12-31')
export function resolveGroup(state: HrState, employeeId: string, date: string) {
  if (!isDate(date)) return undefined
  const a = state.groupAssignments.find(
    (x) =>
      x.employeeId === employeeId && x.from <= date && (!endOf(state, x) || date < endOf(state, x))
  )
  return a ? state.groups.find((g) => g.id === a.groupId) : undefined
}
export function groupStatus(state: HrState, g: AttendanceGroup | undefined, date: string): string {
  if (!g) return '此日無群組指派'
  if (g.status !== 'published') return '尚未發布'
  if (!g.active) return '已停用'
  if (!isDate(date)) return '展示日期無效'
  if (date < g.from) return '尚未生效'
  if (g.to && date >= g.to) return '已失效'
  for (const pointId of g.locations) {
    const point = state.clockPoints?.find((item) => item.id === pointId)
    if (!point) return `打卡點 ${pointId} 不存在`
    if (!point.active) return `${point.name}：已停用`
  }
  if (g.migrated) {
    for (const legacyLocation of g.locations) {
      const atom = state.settings.find((item) => item.id === legacyLocation)
      if (atom) {
        const status = settingStatus(atom, date)
        if (status !== '有效') return `${atom.name}：${status}`
      }
    }
  }
  for (const id of [
    g.shift,
    ...(g.calendarId ? [g.calendarId] : []),
    ...(state.schemaVersion < 7 ? g.methods : []),
    ...g.rules,
    ...(g.workMode === 'scheduled' ? g.eligible : [])
  ]) {
    const atom = state.settings.find((s) => s.id === id)
    if (!atom) return `原子版本 ${id} 不存在`
    const status = settingStatus(atom, date)
    if (status !== '有效') return `${atom.name}：${status}`
  }
  return '有效'
}
function covers(from: string, to: string, outerFrom: string, outerTo: string) {
  return from >= outerFrom && (!outerTo || (!!to && to <= outerTo))
}
export function validateGroup(state: HrState, input: GroupInput, ignoreId = '') {
  validateShiftPolicy(input as AttendanceGroup)
  validatePeriod(input.from, input.to)
  if (!input.code.trim() || !input.name.trim()) throw Error('群組代碼與名稱必填；未保存，請補齊')
  if (!/^[A-Za-z0-9_-]+$/.test(input.code))
    throw Error('代碼僅允許英數、底線與連字號；未保存，請修正')
  if (!['fixed', 'scheduled'].includes(input.workMode))
    throw Error('工作制度必填；未保存，請選擇制度')
  if (!input.locations.length || !input.rules.length)
    throw Error('打卡點與打卡規則至少各一項；未保存，請選擇設定版本')
  if (state.schemaVersion < 7 && !input.methods.length)
    throw Error('舊資料的打卡方式版本至少一項；未保存，請選擇原子版本')
  for (const pointId of input.locations) {
    const point = state.clockPoints?.find((item) => item.id === pointId && item.active)
    if (!point) throw Error(`打卡點 ${pointId} 不存在或已停用；未保存，請重新選擇`)
  }
  if (input.familyId && !state.groups.some((g) => g.familyId === input.familyId))
    throw Error('群組系列不存在；未保存，請重新選擇')
  if (input.calendarId) {
    const calendar = requireSetting(state, input.calendarId, input.from, '公司行事曆')
    if (!covers(input.from, input.to, calendar.from, calendar.to))
      throw Error('行事曆版本未涵蓋群組全期間；未保存，請調整期間')
  }
  if (
    state.groups.some(
      (g) => g.id !== ignoreId && g.code === input.code && g.familyId !== input.familyId
    )
  )
    throw Error('代碼已被另一系列使用；未保存，請更換代碼')
  for (const [ids, kind] of [
    [[input.shift], '班別範本'],
    [state.schemaVersion < 7 ? input.methods : [], '打卡方式'],
    [input.rules, '打卡規則'],
    [input.workMode === 'scheduled' ? input.eligible : [], '班別範本']
  ] as const) {
    for (const id of ids) {
      const atom = requireSetting(state, id, input.from, kind)
      if (!covers(input.from, input.to, atom.from, atom.to))
        throw Error(`${atom.name}未涵蓋群組全期間；未保存，請縮短期間或選擇適用版本`)
    }
  }
}
export function groupReferences(state: HrState, id: string, date: string) {
  const all = state.groupAssignments.filter((a) => a.groupId === id)
  return {
    total: all.length,
    effective: all.filter((a) => !endOf(state, a) || endOf(state, a) > date),
    future: all.filter((a) => a.from > date && (!endOf(state, a) || endOf(state, a) > date))
  }
}
export function checkAssignment(state: HrState, input: Omit<GroupAssignment, 'id' | 'at'>) {
  validatePeriod(input.from, input.to)
  if (!resolveEmployee(state, input.employeeId, input.from))
    throw Error('此日無適用人員版本；未保存，請先建立人員')
  const g = state.groups.find((g) => g.id === input.groupId)
  const status = groupStatus(state, g, input.from)
  if (!g || status !== '有效') throw Error(`${status}；未保存，請選擇此日有效的已發布群組`)
  if (!covers(input.from, input.to, g.from, g.to))
    throw Error('指派超出群組有效期間；未保存，請縮短期間')
  if (
    state.groupAssignments.some(
      (a) =>
        a.employeeId === input.employeeId && overlaps(a.from, endOf(state, a), input.from, input.to)
    )
  )
    throw Error('此員工指派期間重疊；未保存，請先結束原指派或調整日期')
  // Validate atoms for the entire assignment, including migrated groups with legacy expired references.
  for (const id of [
    g.shift,
    ...(g.calendarId ? [g.calendarId] : []),
    ...(state.schemaVersion < 7 ? g.methods : []),
    ...g.rules,
    ...(g.workMode === 'scheduled' ? g.eligible : [])
  ]) {
    const atom = requireSetting(state, id, input.from)
    if (!covers(input.from, input.to, atom.from, atom.to))
      throw Error('原子版本未涵蓋指派期間；未保存，請調整期間')
  }
}
export const groupRepository = {
  createDraft(state: HrState, input: GroupInput) {
    validateGroup(state, input)
    const id = crypto.randomUUID(),
      familyId = input.familyId || id
    const group: AttendanceGroup = {
      ...cloneRecord(input),
      id,
      familyId,
      version:
        Math.max(0, ...state.groups.filter((g) => g.familyId === familyId).map((g) => g.version)) +
        1,
      active: true,
      status: 'draft',
      eligible: input.workMode === 'scheduled' ? [...input.eligible] : []
    }
    state.groups.push(group)
    return id
  },
  publish(state: HrState, id: string) {
    const g = state.groups.find((g) => g.id === id)
    if (!g || g.status !== 'draft' || !g.active)
      throw Error('只有草稿且啟用中的版本可發布；未變更，請複製新版本')
    if (state.schemaVersion >= 7 && !g.calendarId)
      throw Error('發布前必須選擇公司行事曆版本；草稿仍保留，請補齊後再發布')
    validateGroup(state, g, id)
    g.status = 'published'
  },
  disable(state: HrState, id: string, date: string) {
    if (!isDate(date)) throw Error('日期無效；未停用，請修正展示日期')
    const g = state.groups.find((g) => g.id === id)
    if (!g || !g.active) throw Error('群組不存在或已停用；未變更，請重新整理')
    const refs = groupReferences(state, id, date)
    if (refs.effective.length)
      throw Error(
        `仍有 ${refs.effective.length} 筆有效引用（未來 ${refs.future.length} 筆）；未停用，請先結束指派`
      )
    g.active = false
  },
  assign(state: HrState, input: Omit<GroupAssignment, 'id' | 'at'>) {
    checkAssignment(state, input)
    state.groupAssignments.push({
      ...cloneRecord(input),
      id: crypto.randomUUID(),
      at: new Date().toISOString()
    })
  },
  replaceAssignment(state: HrState, input: Omit<GroupAssignment, 'id' | 'at'>, reason: string) {
    if (!reason.trim()) throw Error('換版原因必填；未保存，請補齊')
    const draft = cloneRecord(state)
    const previous = draft.groupAssignments.find(
      (a) =>
        a.employeeId === input.employeeId &&
        a.from < input.from &&
        (!endOf(draft, a) || input.from < endOf(draft, a))
    )
    if (!previous) throw Error('換版日沒有可接續的舊指派；未保存，請使用新增指派或調整日期')
    if (draft.assignmentEnds.some((x) => x.assignmentId === previous.id))
      throw Error('原指派已有結束異動；未保存，請改用新增指派')
    groupRepository.endAssignment(draft, previous.id, input.from, reason)
    groupRepository.assign(draft, input)
    state.groupAssignments = draft.groupAssignments
    state.assignmentEnds = draft.assignmentEnds
  },
  endAssignment(state: HrState, id: string, to: string, reason: string) {
    const a = state.groupAssignments.find((a) => a.id === id)
    if (!a || state.assignmentEnds.some((x) => x.assignmentId === id))
      throw Error('指派不存在或已結束；未變更，請檢查紀錄')
    validatePeriod(a.from, to)
    if (!to || (a.to && to > a.to) || !reason.trim())
      throw Error('結束日不得晚於原失效日且原因必填；未保存，請修正')
    state.assignmentEnds.push({
      assignmentId: id,
      to,
      reason: reason.trim(),
      at: new Date().toISOString()
    })
  },
  savePerson(state: HrState, input: PersonInput) {
    const allowed = [
      'id',
      'name',
      'dept',
      'title',
      'status',
      'from',
      'to',
      'companyId',
      'departmentId',
      'teamId',
      'phone',
      'email',
      'emergencyContact',
      'emergencyContactName',
      'emergencyContactPhone',
      'hireDate',
      'employmentStage',
      'probationEndDate',
      'supervisorId',
      'updatedAt'
    ]
    if (Object.keys(input).some((key) => !allowed.includes(key)))
      throw Error('不可寫入零散出勤或薪資欄位；未保存，請使用群組指派或薪資專區')
    validatePeriod(input.from, input.to)
    validateEmergencyContact(input)
    if (
      input.employmentStage === '試用' &&
      (!input.probationEndDate || input.probationEndDate < input.hireDate)
    )
      throw Error('試用轉正日必填且不得早於到職日')
    if (
      !input.name.trim() ||
      !input.companyId ||
      !input.departmentId ||
      !['在職', '留停', '離職'].includes(input.status)
    )
      throw Error('姓名、公司、部門及任職狀態必填；未保存，請補齊')
    const department = state.organizations.find(
      (unit) =>
        unit.id === input.departmentId &&
        unit.type === 'department' &&
        unit.parentId === input.companyId
    )
    if (!department) throw Error('部門與公司不相容；請重新選擇')
    if (
      input.teamId &&
      !state.organizations.some(
        (unit) =>
          unit.id === input.teamId && unit.type === 'team' && unit.parentId === input.departmentId
      )
    )
      throw Error('組別與部門不相容；請重新選擇')
    const old = state.employees.find((e) => e.id === input.id)
    const prior =
      state.employeeVersions
        .filter((v) => v.employeeId === input.id && v.profile.from <= input.from)
        .reduce<
          Employee | undefined
        >((e, v) => (!e || v.profile.from >= e.from ? v.profile : e), undefined) || old
    // Legacy atom fields are unchanged readonly compatibility, never copied from submitted inputs.
    const after: Employee = {
      ...(prior || {
        salary: 0,
        pay: '',
        leave: '',
        shift: '',
        location: '',
        method: '',
        eligible: [],
        workMode: 'fixed' as const
      }),
      ...cloneRecord(input)
    }
    state.employeeVersions.push({
      id: crypto.randomUUID(),
      employeeId: input.id,
      recordedAt: new Date().toISOString(),
      profile: cloneRecord(after)
    })
    if (old) {
      state.assignments.push({
        at: new Date().toISOString(),
        employee: input.id,
        before: cloneRecord(prior!),
        after: cloneRecord(after)
      })
      Object.assign(old, after)
    } else state.employees.push(after)
  }
}
