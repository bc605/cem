import type {
  AttendanceGroup,
  ClockAction,
  ClockCorrection,
  ClockEvent,
  ClockMethod,
  HrState,
  ScheduleRequest,
  WorkLog
} from '@/types/hr'
import { isDate, requireSetting, resolveEmployee } from './effective-period'
import { endOf, groupStatus, resolveGroup } from './groups'
import { isWorkdayLocked } from './workdays'
import { resolveShiftTime } from './time-settings'

export type AttendancePolicy = {
  employeeId: string
  workDate: string
  group: AttendanceGroup
  assignmentId: string
  isWorkday: boolean
  reason: string
  expectedStart: string
  expectedEnd: string
  authorizedPointIds: string[]
}

const change = (state: HrState, input: Omit<HrState['changeRecords'][number], 'id'>) =>
  state.changeRecords.unshift({ id: crypto.randomUUID(), ...input })

export function resolveAttendancePolicy(
  state: HrState,
  employeeId: string,
  workDate: string
): AttendancePolicy {
  if (!isDate(workDate)) throw Error('工作日期格式不正確')
  const employee = resolveEmployee(state, employeeId, workDate)
  if (!employee || employee.status !== '在職') throw Error('此日期沒有可用的在職身分')
  const group = resolveGroup(state, employeeId, workDate)
  const status = groupStatus(state, group, workDate)
  if (!group || status !== '有效') throw Error(`此日期沒有有效值班：${status}`)
  const assignment = state.groupAssignments.find(
    (item) =>
      item.employeeId === employeeId &&
      item.groupId === group.id &&
      item.from <= workDate &&
      (!endOf(state, item) || workDate < endOf(state, item))
  )
  if (!assignment) throw Error('找不到此日期的有效逐人指派')
  const shiftRow = state.schedule.find(
    (item) => item.employee === employeeId && item.date === workDate && item.status === '已發布'
  )
  const weekday = new Date(`${workDate}T00:00:00Z`).getUTCDay()
  const calendar = group.calendarId
    ? requireSetting(state, group.calendarId, workDate, '公司行事曆').calendar
    : undefined
  const exception = calendar?.exceptions.find((item) => item.date === workDate)
  let isWorkday =
    group.workMode === 'scheduled' ? Boolean(shiftRow && shiftRow.shift !== 'REST') : true
  let reason = group.workMode === 'scheduled' ? '排班制：尚無已發布班表' : '固定值班工作日'
  if (group.workMode === 'fixed' && (group.weeklyRestDays || []).includes(weekday)) {
    isWorkday = false
    reason = `固定休息日：週${'日一二三四五六'[weekday]}`
  }
  if (shiftRow?.shift === 'REST') {
    isWorkday = false
    reason = '已核准排休'
  } else if (shiftRow) {
    isWorkday = true
    reason = `已發布班表：${shiftRow.name}`
  }
  if (exception?.type === 'work') {
    isWorkday = true
    reason = `行事曆工作日：${exception.description}`
  } else if (exception?.type === 'holiday' && group.holidayMode === '休息') {
    isWorkday = false
    reason = `行事曆休假：${exception.description}`
  }
  const settingId = shiftRow?.shift && shiftRow.shift !== 'REST' ? shiftRow.shift : group.shift
  const setting = requireSetting(state, settingId, workDate, '班別範本')
  const resolved = resolveShiftTime(setting)
  const time = resolved.time
  if (!time) throw Error('值班版本缺少可解析的上下班時間')
  return {
    employeeId,
    workDate,
    group,
    assignmentId: assignment.id,
    isWorkday,
    reason,
    expectedStart: time.start,
    expectedEnd: time.end,
    authorizedPointIds: group.locations.filter((id) =>
      state.clockPoints.some((point) => point.id === id && point.active)
    )
  }
}

function minutes(value: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) throw Error('時間格式需為 HH:mm')
  const hour = Number(match[1]),
    minute = Number(match[2])
  if (hour > 23 || minute > 59) throw Error('時間超出有效範圍')
  return hour * 60 + minute
}

export function determineClockResult(
  policy: AttendancePolicy,
  action: ClockAction,
  time: string,
  pointAuthorized: boolean,
  devicePassed: boolean
) {
  const issues: string[] = []
  if (!policy.isWorkday) issues.push(policy.reason)
  if (!pointAuthorized) issues.push('非本人值班授權打卡點')
  if (!devicePassed) issues.push('裝置位置驗證未通過')
  const actual = minutes(time)
  const expected = minutes(action === '上班' ? policy.expectedStart : policy.expectedEnd)
  const allowance = policy.group.flexible ? policy.group.flexibleMinutes || 0 : 0
  if (action === '上班' && actual > expected + allowance) issues.push('遲到')
  if (action === '下班' && actual < expected - allowance) issues.push('早退')
  return issues.length ? issues.join('；') : '正常'
}

export function appendClockEvent(
  state: HrState,
  input: {
    employeeId: string
    workDate: string
    action: ClockAction
    time: string
    clockPointId: string
    method: ClockMethod
    devicePassed: boolean
    actor: string
    at: string
    source?: ClockEvent['source']
    reason?: string
  }
): ClockEvent {
  const policy = resolveAttendancePolicy(state, input.employeeId, input.workDate)
  const point = state.clockPoints.find((item) => item.id === input.clockPointId && item.active)
  if (!point || !point.methods.includes(input.method)) throw Error('打卡點或驗證方式無效')
  const pointAuthorized = policy.authorizedPointIds.includes(point.id)
  const event: ClockEvent = {
    id: crypto.randomUUID(),
    employeeId: input.employeeId,
    workDate: input.workDate,
    action: input.action,
    occurredAt: input.at,
    time: input.time,
    clockPointId: point.id,
    method: input.method,
    deviceValidation: input.devicePassed ? '通過' : '未通過',
    pointAuthorization: pointAuthorized ? '通過' : '未授權',
    scheduleResult: determineClockResult(
      policy,
      input.action,
      input.time,
      pointAuthorized,
      input.devicePassed
    ),
    source: input.source || '員工打卡',
    actor: input.actor,
    reason: input.reason || ''
  }
  state.clockEvents.push(event)
  return event
}

export function correctionUsage(state: HrState, employeeId: string, month: string) {
  // Prototype policy: each pending or approved card request counts once; rejected/withdrawn requests do not.
  const used = state.clockCorrections.filter(
    (item) =>
      item.employeeId === employeeId &&
      item.workDate.startsWith(month) &&
      ['待審核', '已核准'].includes(item.status)
  ).length
  const policy = resolveAttendancePolicy(state, employeeId, `${month}-15`)
  const limit = policy.group.monthlyCorrectionLimit || 0
  return { used, limit, remaining: Math.max(0, limit - used) }
}

export function createClockCorrection(
  state: HrState,
  input: Pick<
    ClockCorrection,
    'employeeId' | 'workDate' | 'action' | 'requestedTime' | 'reason' | 'attachments'
  >,
  at: string
) {
  resolveAttendancePolicy(state, input.employeeId, input.workDate)
  minutes(input.requestedTime)
  if (!input.reason.trim()) throw Error('補卡原因必填')
  if (
    state.clockCorrections.some(
      (item) =>
        item.employeeId === input.employeeId &&
        item.workDate === input.workDate &&
        item.action === input.action &&
        item.status === '待審核'
    )
  )
    throw Error('同一工作日與卡別已有待審申請')
  const usage = correctionUsage(state, input.employeeId, input.workDate.slice(0, 7))
  if (usage.used >= usage.limit) throw Error('已達此工作月份的補打卡上限')
  const request: ClockCorrection = {
    id: crypto.randomUUID(),
    ...input,
    reason: input.reason.trim(),
    attachments: [...input.attachments],
    status: '待審核',
    requestedAt: at,
    reviewer: '',
    opinion: '',
    decidedAt: '',
    approvedTime: ''
  }
  state.clockCorrections.push(request)
  change(state, {
    entity: '補打卡',
    employeeId: input.employeeId,
    date: input.workDate,
    before: '未申請',
    after: `${input.action} ${input.requestedTime} 待審核`,
    reason: request.reason,
    actor: input.employeeId,
    at
  })
  return request
}

export function decideClockCorrection(
  state: HrState,
  requestId: string,
  approved: boolean,
  opinion: string,
  actor: string,
  at: string
) {
  if (!opinion.trim()) throw Error('補卡審核意見必填')
  const request = state.clockCorrections.find((item) => item.id === requestId)
  if (!request || request.status !== '待審核') throw Error('補卡申請不存在或已處理')
  request.status = approved ? '已核准' : '已駁回'
  request.reviewer = actor
  request.opinion = opinion.trim()
  request.decidedAt = at
  request.approvedTime = approved ? request.requestedTime : ''
  change(state, {
    entity: '補打卡',
    employeeId: request.employeeId,
    date: request.workDate,
    before: '待審核',
    after: `${request.status}${approved ? `：${request.action} ${request.approvedTime}` : ''}`,
    reason: request.opinion,
    actor,
    at
  })
  return request
}

export function restDaySummary(state: HrState, employeeId: string, month: string) {
  const policy = resolveAttendancePolicy(state, employeeId, `${month}-15`)
  const required = policy.group.minimumMonthlyRestDays || 0
  const approved = new Set(
    state.schedule
      .filter(
        (item) =>
          item.employee === employeeId && item.date.startsWith(month) && item.shift === 'REST'
      )
      .map((item) => item.date)
  ).size
  const pending = new Set(
    state.scheduleRequests
      .filter(
        (item) =>
          item.employeeId === employeeId &&
          item.month === month &&
          item.status === '待審核' &&
          item.requestType === 'rest'
      )
      .flatMap((item) => item.days.map((day) => day.date))
  ).size
  return { required, approved, pending, remaining: Math.max(0, required - approved - pending) }
}

export function validateScheduleRequest(state: HrState, request: ScheduleRequest, today: string) {
  const next = new Date(`${today.slice(0, 7)}-01T00:00:00Z`)
  next.setUTCMonth(next.getUTCMonth() + 1)
  const expectedMonth = next.toISOString().slice(0, 7)
  if (
    request.month !== expectedMonth ||
    request.days.some((day) => !isDate(day.date) || !day.date.startsWith(expectedMonth))
  )
    throw Error('員工僅可逐日申請下個月排休')
  if (request.requestType !== 'rest') throw Error('排休申請不可用來選擇上班班別')
  if (!request.reason.trim() || !request.days.length) throw Error('申請原因與至少一個排休日必填')
  if (new Set(request.days.map((day) => day.date)).size !== request.days.length)
    throw Error('同一日期不可重複申請排休')
  for (const day of request.days) {
    const policy = resolveAttendancePolicy(state, request.employeeId, day.date)
    if (policy.group.workMode !== 'scheduled') throw Error('只有「是，採排班制」的值班可申請月排休')
    if (!policy.group.allowRestDaySchedule) throw Error('此值班版本尚未開啟月排休規則')
    if (
      state.schedule.some(
        (item) =>
          item.employee === request.employeeId && item.date === day.date && item.shift === 'REST'
      )
    )
      throw Error(`${day.date} 已有核准排休`)
    if (isWorkdayLocked(state, day.date)) throw Error(`${day.date} 已月結，不能申請或核准排休`)
    if (
      state.leaveRequests.some(
        (leave) =>
          leave.employeeId === request.employeeId &&
          leave.status === '已核准' &&
          leave.from <= day.date &&
          day.date <= leave.to
      )
    )
      throw Error(`${day.date} 已有核准請假，不能重複排休`)
  }
}

export function decideRestRequest(
  state: HrState,
  requestId: string,
  approved: boolean,
  opinion: string,
  actor: string,
  at: string
) {
  if (!opinion.trim()) throw Error('審核意見必填')
  const request = state.scheduleRequests.find((item) => item.id === requestId)
  if (!request || request.status !== '待審核') throw Error('排休申請不存在或已處理')
  const previousMonth = new Date(`${request.month}-01T00:00:00Z`)
  previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1)
  validateScheduleRequest(state, request, `${previousMonth.toISOString().slice(0, 7)}-15`)
  if (approved)
    request.days.forEach((day) =>
      state.schedule.push({
        employee: request.employeeId,
        date: day.date,
        shift: 'REST',
        name: '核准排休',
        status: '已發布'
      })
    )
  request.status = approved ? '已核准' : '已駁回'
  request.opinion = opinion.trim()
  request.decidedAt = at
  change(state, {
    entity: '排休',
    employeeId: request.employeeId,
    date: request.month,
    before: '待審核',
    after: request.status,
    reason: request.opinion,
    actor,
    at
  })
}

export function submitStructuredWorkLog(
  state: HrState,
  input: {
    employeeId: string
    date: string
    completed: string
    issues?: string
    nextStep?: string
    attachments?: string[]
    actor: string
    proxyReason?: string
  },
  at: string
): WorkLog {
  const policy = resolveAttendancePolicy(state, input.employeeId, input.date)
  if (!policy.group.requireWorkLog) throw Error('此員工當日值班未要求工作日誌')
  const out = state.clockEvents.some(
    (event) =>
      event.employeeId === input.employeeId &&
      event.workDate === input.date &&
      event.action === '下班'
  )
  if (!out) throw Error('完成下班打卡後才能提交工作日誌')
  if (!input.completed.trim()) throw Error('已完成工作必填')
  if (
    state.workLogs.some(
      (item) =>
        item.employeeId === input.employeeId && item.date === input.date && item.status === '已提交'
    )
  )
    throw Error('此工作日誌已提交，不可重複建立')
  if (input.actor !== input.employeeId && !input.proxyReason?.trim()) throw Error('代填原因必填')
  const log: WorkLog = {
    id: crypto.randomUUID(),
    employeeId: input.employeeId,
    date: input.date,
    content: input.completed.trim(),
    attachment: (input.attachments || []).join('、'),
    status: '已提交',
    supervisorId: state.employees.find((item) => item.id === input.employeeId)?.supervisorId || '',
    completed: input.completed.trim(),
    issues: input.issues?.trim() || '',
    nextStep: input.nextStep?.trim() || '',
    attachments: input.attachments || [],
    actor: input.actor,
    proxyReason: input.proxyReason?.trim() || '',
    submittedAt: at
  }
  state.workLogs.unshift(log)
  change(state, {
    entity: '工作日誌',
    employeeId: input.employeeId,
    date: input.date,
    before: '未提交',
    after: '已提交',
    reason: input.actor === input.employeeId ? '員工提交' : `代填：${log.proxyReason}`,
    actor: input.actor,
    at
  })
  return log
}

export function ipv4InRange(ip: string, range: string) {
  const parse = (value: string) => {
    const parts = value.split('.').map(Number)
    if (
      parts.length !== 4 ||
      parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
    )
      return null
    return parts.reduce((sum, part) => (sum * 256 + part) >>> 0, 0)
  }
  const [base, prefixText] = range.split('/')
  const value = parse(ip),
    network = parse(base)
  if (value == null || network == null) return false
  if (prefixText == null) return value === network
  const prefix = Number(prefixText)
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  return (value & mask) === (network & mask)
}
