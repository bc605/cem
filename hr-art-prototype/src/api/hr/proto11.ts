import type {
  AttendanceGroup,
  ChangeRecord,
  ClockMethod,
  ClockPoint,
  Employee,
  HrState,
  LeaveRequest,
  LeaveTypeRule,
  ScheduleRequest,
  WorkLog
} from '@/types/hr'
import {
  appendClockEvent,
  createClockCorrection,
  decideClockCorrection,
  decideRestRequest,
  ipv4InRange,
  resolveAttendancePolicy,
  submitStructuredWorkLog,
  validateScheduleRequest
} from './attendance-contract'

const phonePattern = /^[0-9+()\-\s]{8,20}$/

export function validateEmergencyContact(employee: Partial<Employee>): void {
  const name = employee.emergencyContactName?.trim() || ''
  const phone = employee.emergencyContactPhone?.trim() || ''
  if (Boolean(name) !== Boolean(phone)) throw Error('緊急聯絡人姓名與電話需同時填寫')
  if (phone && !phonePattern.test(phone)) throw Error('緊急聯絡人電話格式不正確')
}

export function autoConfirmProbation(state: HrState, today: string): string[] {
  const converted: string[] = []
  for (const employee of state.employees) {
    if (
      employee.status !== '在職' ||
      employee.employmentStage !== '試用' ||
      !employee.probationEndDate ||
      employee.probationEndDate > today
    )
      continue
    const effectiveDate = employee.probationEndDate
    employee.employmentStage = '正式'
    employee.probationEndDate = ''
    const latest = [...state.employeeVersions]
      .filter((version) => version.employeeId === employee.id)
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0]
    if (latest) {
      latest.profile.employmentStage = '正式'
      latest.profile.probationEndDate = ''
    }
    const eventId = `auto-confirm-${employee.id}-${effectiveDate}`
    if (!state.employmentEvents.some((event) => event.id === eventId)) {
      state.employmentEvents.push({
        id: eventId,
        employeeId: employee.id,
        type: '自動轉正',
        effectiveDate,
        reason: '已達試用轉正日',
        actor: '系統',
        companyId: employee.companyId,
        departmentId: employee.departmentId,
        teamId: employee.teamId,
        recordedAt: `${effectiveDate}T00:00:00+08:00`
      })
    }
    converted.push(employee.id)
  }
  return converted
}

export function validateShiftPolicy(group: AttendanceGroup): void {
  const restDays = group.weeklyRestDays || []
  if (new Set(restDays).size !== restDays.length || restDays.some((day) => day < 0 || day > 6))
    throw Error('固定休息日不可重複且必須為星期日到星期六')
  if (group.workMode === 'fixed' && group.twoDayWeekend && restDays.length < 2)
    throw Error('週休二日至少需選擇兩個休息日')
  if (group.workMode === 'scheduled' && restDays.length)
    throw Error('排班制使用月排休，不可同時套用固定星期休息日')
  if (!group.allowRestDaySchedule && (group.minimumMonthlyRestDays || 0) > 0)
    throw Error('未開放休息日排班時，不需設定每月最低休息日')
  if ((group.flexibleMinutes || 0) < 0 || (group.flexibleMinutes || 0) > 240)
    throw Error('彈性分鐘數需介於 0 到 240')
  if (!group.flexible && (group.flexibleMinutes || 0) !== 0)
    throw Error('未啟用彈性工時時，彈性分鐘數必須為 0')
  if ((group.monthlyCorrectionLimit || 0) < 0 || (group.monthlyCorrectionLimit || 0) > 31)
    throw Error('每月補打卡上限需介於 0 到 31')
  if (!group.locations.length) throw Error('至少選擇一個已啟用打卡點')
}

export function testClockPoint(
  point: ClockPoint,
  sample: { latitude?: number; longitude?: number; ip?: string; ssid?: string }
): { passed: boolean; message: string } {
  if (!point.active) return { passed: false, message: '打卡點已停用' }
  if (point.methods.includes('GPS 定位') && sample.latitude != null && sample.longitude != null) {
    if (
      sample.latitude < -90 ||
      sample.latitude > 90 ||
      sample.longitude < -180 ||
      sample.longitude > 180
    )
      return { passed: false, message: '測試經緯度超出合法範圍' }
    const lat = point.latitude || 0
    const lng = point.longitude || 0
    const meters = Math.hypot((sample.latitude - lat) * 111000, (sample.longitude - lng) * 101000)
    return meters <= (point.radiusMeters || 0)
      ? { passed: true, message: '範例位置位於允許半徑內' }
      : { passed: false, message: '範例位置超出允許半徑' }
  }
  if (point.methods.includes('Wi-Fi IP') && sample.ip) {
    const passed = point.ipRanges.some((range) => ipv4InRange(sample.ip!, range))
    return { passed, message: passed ? '測試 IP 符合允許範圍' : '測試 IP 不在允許範圍' }
  }
  if (point.methods.includes('Wi-Fi 機名稱') && sample.ssid) {
    const passed = point.ssids.includes(sample.ssid)
    return { passed, message: passed ? '測試 SSID 符合' : '測試 SSID 不符合' }
  }
  return { passed: false, message: '請輸入此打卡方式所需的測試資料' }
}

export function submitScheduleRequest(
  state: HrState,
  request: ScheduleRequest,
  today: string
): void {
  validateScheduleRequest(state, request, today)
  state.scheduleRequests.push(request)
}

export function reviewScheduleRequest(
  state: HrState,
  requestId: string,
  approved: boolean,
  opinion: string,
  at: string
) {
  decideRestRequest(state, requestId, approved, opinion, 'hr', at)
}

export function canSubmitWorkLog(state: HrState, employeeId: string, date: string): boolean {
  try {
    return Boolean(resolveAttendancePolicy(state, employeeId, date).group.requireWorkLog)
  } catch {
    return false
  }
}

export function reviewLeaveRequest(
  state: HrState,
  requestId: string,
  approved: boolean,
  opinion: string,
  at: string
) {
  if (!opinion.trim()) throw Error('審核意見必填')
  const request = state.leaveRequests.find((item) => item.id === requestId)
  if (!request || request.status !== '待審核') throw Error('請假單不存在或已審核')
  if (state.closed) throw Error('出勤已月結，請先解除月結或依例外流程處理')
  if (
    approved &&
    state.leaveRequests.some(
      (item) =>
        item.id !== request.id &&
        item.employeeId === request.employeeId &&
        item.status === '已核准' &&
        item.from <= request.to &&
        request.from <= item.to
    )
  )
    throw Error('請假期間與既有核准請假重疊')
  const balance = state.leaveLedger
    .filter(
      (entry) =>
        entry.employeeId === request.employeeId && entry.leaveTypeId === request.leaveTypeId
    )
    .reduce((sum, entry) => sum + entry.hours, 0)
  if (approved && balance < request.hours)
    throw Error(`可用額度不足：目前 ${balance} 小時，申請 ${request.hours} 小時`)
  request.status = approved ? '已核准' : '已駁回'
  request.opinion = opinion
  request.reviewer = '目前使用者'
  request.decidedAt = at
  if (
    approved &&
    !state.leaveLedger.some(
      (entry) => entry.requestId === request.id && entry.action === '核准扣除'
    )
  ) {
    state.leaveLedger.unshift({
      id: crypto.randomUUID(),
      employeeId: request.employeeId,
      leaveTypeId: request.leaveTypeId,
      requestId: request.id,
      hours: -request.hours,
      action: '核准扣除',
      actor: 'hr',
      at,
      note: `核准請假 ${request.from}～${request.to}`
    })
  }
  state.changeRecords.unshift({
    id: `change-${request.id}-${Date.now()}`,
    entity: '假別',
    employeeId: request.employeeId,
    date: request.from,
    before: '待審核',
    after: request.status,
    reason: opinion,
    actor: '目前使用者',
    at
  })
}

export function withdrawLeaveRequest(
  state: HrState,
  requestId: string,
  reason: string,
  actor: string,
  at: string
): void {
  if (!reason.trim()) throw Error('撤銷原因必填')
  const request = state.leaveRequests.find((item) => item.id === requestId)
  if (!request || !['待審核', '已核准'].includes(request.status)) throw Error('此請假單不可撤銷')
  const wasApproved = request.status === '已核准'
  request.status = '已撤回'
  if (
    wasApproved &&
    !state.leaveLedger.some(
      (entry) => entry.requestId === request.id && entry.action === '撤銷返還'
    )
  ) {
    state.leaveLedger.unshift({
      id: crypto.randomUUID(),
      employeeId: request.employeeId,
      leaveTypeId: request.leaveTypeId,
      requestId: request.id,
      hours: request.hours,
      action: '撤銷返還',
      actor,
      at,
      note: `撤銷請假：${reason.trim()}`
    })
  }
  state.changeRecords.unshift({
    id: crypto.randomUUID(),
    entity: '假別',
    employeeId: request.employeeId,
    date: request.from,
    before: wasApproved ? '已核准' : '待審核',
    after: '已撤回',
    reason: reason.trim(),
    actor,
    at
  })
}

export function addManualClock(
  state: HrState,
  input: {
    employeeId: string
    date: string
    clockIn: string
    clockOut: string
    reason: string
    actor?: string
  },
  at: string
): void {
  if (!input.employeeId || !input.date || !input.reason.trim())
    throw Error('員工、日期與人工新增原因必填')
  if (!input.clockIn && !input.clockOut) throw Error('請選擇上班或下班，並填寫打卡時間')
  if (
    [input.clockIn, input.clockOut].some((time) => time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
  )
    throw Error('打卡時間格式必須為 00:00 至 23:59')
  const policy = resolveAttendancePolicy(state, input.employeeId, input.date)
  const point = state.clockPoints.find((item) => item.id === policy.authorizedPointIds[0])
  if (!point) throw Error('此員工當日沒有可用的授權打卡點')
  const actor = input.actor || 'hr'
  if (input.clockIn)
    appendClockEvent(state, {
      employeeId: input.employeeId,
      workDate: input.date,
      action: '上班',
      time: input.clockIn,
      clockPointId: point.id,
      method: point.methods[0],
      devicePassed: true,
      actor,
      at,
      source: '人工新增',
      reason: input.reason
    })
  if (input.clockOut)
    appendClockEvent(state, {
      employeeId: input.employeeId,
      workDate: input.date,
      action: '下班',
      time: input.clockOut,
      clockPointId: point.id,
      method: point.methods[0],
      devicePassed: true,
      actor,
      at,
      source: '人工新增',
      reason: input.reason
    })
  state.attendance.unshift({
    id: crypto.randomUUID(),
    employee: input.employeeId,
    date: input.date,
    raw: '無原始事件',
    request: `${input.clockIn || '—'}／${input.clockOut || '—'}`,
    status: '人工新增',
    decision: '已由管理端新增',
    clockIn: input.clockIn,
    clockOut: input.clockOut,
    source: '人工新增',
    validationResult: '人工事件，不執行裝置驗證',
    exception: '保留人工新增標記',
    correctionCount: 1,
    history: [`${at} ${actor}：${input.reason}`]
  })
  state.changeRecords.unshift({
    id: crypto.randomUUID(),
    entity: '打卡',
    employeeId: input.employeeId,
    date: input.date,
    before: '無人工事件',
    after: `${input.clockIn || '—'}／${input.clockOut || '—'}`,
    reason: input.reason,
    actor,
    at
  })
}

type EmployeeClockAction = '上班' | '下班'

/** Employee-side event: append a raw clock event without changing an approved correction. */
export function recordEmployeeClock(
  state: HrState,
  input: {
    employeeId: string
    date: string
    time: string
    action: EmployeeClockAction
    clockPointId: string
    method: ClockMethod
    passed: boolean
  },
  at: string
): void {
  if (!/^\d{2}:\d{2}$/.test(input.time)) throw Error('打卡時間格式不正確')
  const employee = state.employees.find((item) => item.id === input.employeeId)
  if (!employee || employee.status !== '在職') throw Error('目前帳號沒有可用的在職身分')
  const point = state.clockPoints.find((item) => item.id === input.clockPointId && item.active)
  if (!point || !point.methods.includes(input.method))
    throw Error('請選擇有效且已啟用的打卡點與方式')
  let row = state.attendance.find(
    (item) =>
      item.employee === input.employeeId && item.date === input.date && item.source === '原始'
  )
  if (input.action === '上班' && row?.clockIn) throw Error('今日已完成上班打卡，請勿重複送出')
  if (input.action === '下班' && !row?.clockIn) throw Error('請先完成上班打卡，才能進行下班打卡')
  if (input.action === '下班' && row?.clockOut) throw Error('今日已完成下班打卡，請勿重複送出')
  const event = appendClockEvent(state, {
    employeeId: input.employeeId,
    workDate: input.date,
    time: input.time,
    action: input.action,
    clockPointId: input.clockPointId,
    method: input.method,
    devicePassed: input.passed,
    actor: input.employeeId,
    at
  })
  if (input.action === '上班') {
    row = {
      id: crypto.randomUUID(),
      employee: input.employeeId,
      date: input.date,
      raw: `${input.time} 上班`,
      request: '',
      status: event.scheduleResult === '正常' ? '正常' : '異常',
      decision: '',
      clockIn: input.time,
      source: '原始',
      clockPointId: point.id,
      validationMethod: input.method,
      validationResult: input.passed ? '模擬驗證通過' : '模擬驗證未通過',
      exception: event.scheduleResult === '正常' ? '' : event.scheduleResult,
      correctionCount: 0,
      history: [`${at} 員工前台：${input.time} 上班打卡`]
    }
    state.attendance.unshift(row)
  } else {
    if (!row) throw Error('找不到上班打卡彙總')
    row.clockOut = input.time
    row.raw = `${row.raw}；${input.time} 下班`
    row.validationResult = input.passed ? '模擬驗證通過' : '模擬驗證未通過'
    if (event.scheduleResult !== '正常') {
      row.status = '異常'
      row.exception = row.exception
        ? `${row.exception}；${event.scheduleResult}`
        : event.scheduleResult
    }
    row.history ||= []
    row.history.push(`${at} 員工前台：${input.time} 下班打卡`)
  }
  state.changeRecords.unshift({
    id: crypto.randomUUID(),
    entity: '打卡',
    employeeId: input.employeeId,
    date: input.date,
    before: input.action === '上班' ? '尚未打卡' : '已上班、未下班',
    after: `${input.time} ${input.action}（${event.scheduleResult}）`,
    reason: '員工前台打卡',
    actor: input.employeeId,
    at
  })
}

export function submitClockCorrection(
  state: HrState,
  input: {
    employeeId: string
    date: string
    reason: string
    action?: '上班' | '下班'
    requestedTime?: string
    attachments?: string[]
  },
  at: string
) {
  const row = state.attendance.find(
    (item) =>
      item.employee === input.employeeId && item.date === input.date && item.source === '原始'
  )
  const action = input.action || (!row?.clockIn ? '上班' : '下班')
  const requestedTime =
    input.requestedTime || (action === '上班' ? row?.clockIn : row?.clockOut) || '09:00'
  const request = createClockCorrection(
    state,
    {
      employeeId: input.employeeId,
      workDate: input.date,
      action,
      requestedTime,
      reason: input.reason,
      attachments: input.attachments || []
    },
    at
  )
  if (row) {
    row.request = `${action} ${requestedTime}：${input.reason.trim()}`
    row.status = '待補卡審核'
    row.correctionCount = (row.correctionCount || 0) + 1
    row.history ||= []
    row.history.push(`${at} 員工前台：提出${action}補卡申請`)
  }
  return request
}

export function reviewClockCorrection(
  state: HrState,
  recordId: string,
  approved: boolean,
  opinion: string,
  at: string
) {
  if (!opinion.trim()) throw Error('補卡審核意見必填')
  const row = state.attendance.find((item) => item.id === recordId)
  const pending =
    state.clockCorrections.find((item) => item.id === recordId) ||
    state.clockCorrections.find(
      (item) =>
        item.employeeId === row?.employee && item.workDate === row?.date && item.status === '待審核'
    )
  if (!pending) throw Error('此筆補卡不存在或已審核')
  const decided = decideClockCorrection(state, pending.id, approved, opinion, 'hr', at)
  if (row) {
    row.status = approved ? '補卡已核准' : '補卡已駁回'
    row.decision = `${row.status}：${opinion.trim()}`
    row.history ||= []
    row.history.push(`${at} hr：${row.decision}`)
  }
  return decided
}

export function resolveAttendanceDisplay(
  state: HrState,
  row: HrState['attendance'][number]
): {
  clockIn: string
  clockOut: string
  source: string
  pointName: string
  method: string
  validation: string
  exception: string
  correctionCount: number
  history: string[]
} {
  const findTime = (label: '上班' | '下班') =>
    [row.raw, row.request]
      .map((value) => value.match(new RegExp(`(\\d{2}:\\d{2})\\s*${label}`))?.[1])
      .find(Boolean) || '歷史資料未記錄'
  const events = state.clockEvents.filter(
    (item) => item.employeeId === row.employee && item.workDate === row.date
  )
  const event = events[0]
  const pointId = event?.clockPointId || row.clockPointId
  const point = state.clockPoints.find((item) => item.id === pointId)
  const rawException = row.raw.match(/缺[^；]+卡/)?.[0]
  const history = row.history?.length
    ? [...row.history]
    : [
        `${row.date} 原始紀錄：${row.raw || '歷史資料未記錄'}`,
        ...(row.request ? [`${row.date} 補登申請：${row.request}`] : []),
        ...(row.decision ? [`核定結果：${row.decision}`] : [])
      ]
  return {
    clockIn: row.clockIn || findTime('上班'),
    clockOut: row.clockOut || findTime('下班'),
    source: row.source || (row.request ? '補登' : '原始'),
    pointName: point?.name || '歷史資料未記錄打卡點',
    method: event?.method || row.validationMethod || '歷史資料未記錄驗證方式',
    validation: event
      ? `裝置${event.deviceValidation}／授權${event.pointAuthorization}`
      : row.validationResult || '歷史資料未記錄驗證結果',
    exception: row.exception || rawException || '無已記錄異常',
    correctionCount: row.correctionCount ?? (row.request ? 1 : 0),
    history
  }
}

export function submitWorkLog(
  state: HrState,
  input: { employeeId: string; date: string; content: string; attachment?: string }
) {
  return submitStructuredWorkLog(
    state,
    {
      employeeId: input.employeeId,
      date: input.date,
      completed: input.content,
      attachments: input.attachment ? [input.attachment] : [],
      actor: input.employeeId
    },
    new Date().toISOString()
  )
}

export function submitEmployeeWorkLog(
  state: HrState,
  input: { employeeId: string; date: string; content: string; attachment?: string }
): void {
  submitWorkLog(state, input)
}

export function migrateProto11(state: HrState, today = '2026-09-16'): HrState {
  state.clockEvents ||= []
  state.clockCorrections ||= []
  state.leaveLedger ||= []
  if (!state.leaveLedger.length)
    state.leaveLedger.push({
      id: 'grant-A0012-LT-1-2026',
      employeeId: 'A0012',
      leaveTypeId: 'LT-1',
      requestId: '',
      hours: 80,
      action: '額度給予',
      actor: 'system',
      at: '2026-01-01T00:00:00+08:00',
      note: '原型年度特休額度'
    })
  if (!state.clockPoints?.length) state.clockPoints = demoClockPoints()
  if (!state.leaveTypes?.length) state.leaveTypes = demoLeaveTypes()
  if (!state.leaveRequests?.length) state.leaveRequests = demoLeaveRequests()
  if (!state.scheduleRequests?.length) state.scheduleRequests = demoScheduleRequests()
  if (!state.workLogs?.length) state.workLogs = demoWorkLogs()
  if (!state.changeRecords?.length) state.changeRecords = demoChangeRecords()
  const calendarId = ensureProto11Calendar(state)
  state.employees.forEach((employee, index) => {
    const missingStage = !employee.employmentStage
    const legacy = employee.emergencyContact || ''
    employee.emergencyContactName ||= legacy.replace(/[0-9+()\-\s]/g, '').trim() || '測試聯絡人'
    employee.emergencyContactPhone ||=
      legacy.match(/[0-9][0-9\-\s]{7,}/)?.[0].trim() || '0900-000-000'
    employee.emergencyContact = ''
    if (missingStage) {
      employee.employmentStage = index === 0 || index === 2 ? '試用' : '正式'
      employee.probationEndDate = index === 0 ? '2026-10-01' : index === 2 ? '2026-09-15' : ''
    }
  })
  state.employeeVersions.forEach((version) => {
    const employee = state.employees.find((item) => item.id === version.employeeId)
    if (employee) {
      version.profile.emergencyContactName ||= employee.emergencyContactName
      version.profile.emergencyContactPhone ||= employee.emergencyContactPhone
      version.profile.emergencyContact = ''
      version.profile.employmentStage ||= employee.employmentStage
      version.profile.probationEndDate = employee.probationEndDate
    }
  })
  state.groups.forEach((group, index) => {
    group.calendarId ||= calendarId
    group.weeklyRestDays = group.workMode === 'scheduled' ? [] : group.weeklyRestDays || [0, 6]
    group.twoDayWeekend = group.workMode === 'scheduled' ? false : (group.twoDayWeekend ?? true)
    group.allowRestDaySchedule ??= group.workMode === 'scheduled'
    group.minimumMonthlyRestDays ??= group.allowRestDaySchedule ? 8 : 0
    group.nationalHolidaySeparate ??= true
    group.holidayMode ||= group.workMode === 'scheduled' ? '可排班' : '休息'
    group.flexible ??= index === 0
    group.flexibleMinutes ??= group.flexible ? 30 : 0
    group.monthlyCorrectionLimit ??= index === 0 ? 3 : 2
    group.requireWorkLog ??= index === 1
    group.note ||= '共用規則版本；需逐位員工指派後生效'
  })
  if (!state.groups.some((group) => group.id === 'G-HISTORY') && state.groups[0]) {
    state.groups.push({
      ...structuredClone(state.groups[0]),
      id: 'G-HISTORY',
      code: 'HIST-01',
      name: '歷史固定值班',
      familyId: 'G-HISTORY',
      version: 1,
      from: '2026-01-01',
      to: '2026-09-01',
      active: false,
      status: 'published'
    })
  }
  autoConfirmProbation(state, today)
  state.scheduleRequests.forEach((request) => {
    request.requestType ||= 'legacy-shift'
  })
  state.schemaVersion = 7
  return validateProto11(state)
}

export function ensureProto11Compatibility(state: HrState): HrState {
  state.clockEvents ||= []
  state.clockCorrections ||= []
  state.leaveLedger ||= []
  if (!state.leaveLedger.length)
    state.leaveLedger.push({
      id: 'grant-A0012-LT-1-2026',
      employeeId: 'A0012',
      leaveTypeId: 'LT-1',
      requestId: '',
      hours: 80,
      action: '額度給予',
      actor: 'system',
      at: '2026-01-01T00:00:00+08:00',
      note: '原型年度特休額度'
    })
  state.groups.forEach((group) => {
    if (group.workMode === 'scheduled') {
      group.weeklyRestDays = []
      group.twoDayWeekend = false
      group.allowRestDaySchedule = true
      group.minimumMonthlyRestDays ||= 8
    }
  })
  ensureProto11Calendar(state)
  state.scheduleRequests.forEach((request) => {
    request.requestType ||= 'legacy-shift'
  })
  state.schemaVersion = 7
  return validateProto11(state)
}

function ensureProto11Calendar(state: HrState): string {
  const calendarId = 'TW-CALENDAR-2026'
  if (!state.settings.some((setting) => setting.id === calendarId)) {
    state.settings.push({
      id: calendarId,
      familyId: 'TW-CALENDAR',
      version: 1,
      to: '',
      kind: '公司行事曆',
      name: '2026 台灣辦公日曆示範版',
      detail: '行政院人事行政總處年度辦公日曆；含公司例外日，非即時同步',
      from: '2026-01-01',
      active: true,
      sourceUrl: 'https://www.dgpa.gov.tw/informationlist?uid=30',
      importedAt: '2026-09-16',
      companyIds: ['C-HG', 'C-CS'],
      calendar: {
        company: '和光數位有限公司',
        timezone: 'Asia/Taipei',
        exceptions: [
          { date: '2026-10-10', type: 'holiday', description: '國定假日示範' },
          { date: '2026-09-26', type: 'work', description: '公司例外補班示範' }
        ]
      }
    })
  }
  return calendarId
}

export function validateProto11(state: HrState): HrState {
  for (const key of [
    'clockPoints',
    'leaveTypes',
    'leaveRequests',
    'scheduleRequests',
    'workLogs',
    'changeRecords',
    'clockEvents',
    'clockCorrections',
    'leaveLedger'
  ] as const)
    if (!Array.isArray(state[key])) throw Error(`第六版 ${key} 結構不完整；原資料未修改`)
  state.employees.forEach(validateEmergencyContact)
  state.groups.forEach(validateShiftPolicy)
  return state
}

function demoClockPoints(): ClockPoint[] {
  return [
    {
      id: 'L1',
      name: '台北總公司 GPS',
      address: '台北市信義區示範路 1 號',
      active: true,
      methods: ['GPS 定位'],
      latitude: 25.033,
      longitude: 121.5654,
      radiusMeters: 150,
      ipRanges: [],
      ssids: []
    },
    {
      id: 'L2',
      name: '台北辦公室網路',
      address: '台北總公司',
      active: true,
      methods: ['Wi-Fi IP'],
      ipRanges: ['10.10.8.0/24'],
      ssids: []
    },
    {
      id: 'L3',
      name: '客服辦公室 Wi-Fi',
      address: '客服部辦公區',
      active: true,
      methods: ['Wi-Fi 機名稱'],
      ipRanges: [],
      ssids: ['HIKARI-HR', 'HIKARI-STAFF']
    }
  ]
}

function demoLeaveTypes(): LeaveTypeRule[] {
  const names = [
    '特別休假',
    '事假',
    '普通傷病假（門診）',
    '普通傷病假（住院）',
    '婚假',
    '喪假',
    '公假',
    '公傷病假',
    '產假',
    '陪產檢及陪產假',
    '生理假',
    '家庭照顧假',
    '安胎休養',
    '育嬰留職停薪'
  ]
  return names.map((name, index) => ({
    id: `LT-${index + 1}`,
    code: `TW-${String(index + 1).padStart(2, '0')}`,
    name,
    source: '台灣法規／公司制度待人資法務確認',
    from: '2026-01-01',
    to: '',
    active: true,
    units: ['日', '半日', '小時'],
    payMode: index === 0 ? '全薪' : '自訂',
    limitNote: '額度與證明依公司適用規則設定',
    approvalNote: '送出後由人資審核',
    payrollNote: '僅規則預覽，不進行薪資結算'
  }))
}

function demoLeaveRequests(): LeaveRequest[] {
  return [
    {
      id: 'LR-001',
      employeeId: 'A0012',
      leaveTypeId: 'LT-1',
      from: '2026-09-20',
      to: '2026-09-20',
      hours: 8,
      reason: '家庭行程',
      status: '待審核',
      reviewer: '王人資',
      opinion: ''
    }
  ]
}
function demoScheduleRequests(): ScheduleRequest[] {
  return [
    {
      id: 'SR-001',
      employeeId: 'A0012',
      month: '2026-10',
      requestType: 'rest',
      days: [
        { date: '2026-10-03', kind: 'rest' },
        { date: '2026-10-05', kind: 'rest' }
      ],
      reason: '下月家庭行程排休',
      status: '待審核',
      opinion: '',
      decidedAt: ''
    }
  ]
}
function demoWorkLogs(): WorkLog[] {
  return [
    {
      id: 'WL-001',
      employeeId: 'A0012',
      date: '2026-09-14',
      content: '完成客服案件整理與交接。',
      attachment: '',
      status: '已提交',
      supervisorId: 'A0018'
    }
  ]
}
function demoChangeRecords(): ChangeRecord[] {
  return [
    {
      id: 'CR-001',
      entity: '補打卡',
      employeeId: 'A0012',
      date: '2026-09-04',
      before: '缺下班卡',
      after: '待審核 18:05',
      reason: '忘記打卡',
      actor: '王建翔',
      at: '2026-09-04T18:10:00+08:00'
    }
  ]
}
