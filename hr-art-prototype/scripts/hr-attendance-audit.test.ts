import assert from 'node:assert/strict'
import test from 'node:test'
import { seed } from '../src/mock/hr'
import {
  appendClockEvent,
  correctionUsage,
  createClockCorrection,
  decideClockCorrection,
  ipv4InRange,
  resolveAttendancePolicy,
  submitStructuredWorkLog
} from '../src/api/hr/attendance-contract'
import { reviewLeaveRequest, withdrawLeaveRequest } from '../src/api/hr/proto11'
import { hrRepository } from '../src/api/hr/repository'
import { migrateHrState } from '../src/api/hr/migration'
import {
  createWorkModeDrafts,
  groupRepository,
  groupStatus,
  normalizeGroupInput,
  switchGroupWorkMode,
  type GroupInput
} from '../src/api/hr/groups'

test('P-SH05 驗證方式只由授權打卡點決定，舊群組方式版本不再形成第二來源', () => {
  const state = seed()
  const policy = resolveAttendancePolicy(state, 'A0012', '2026-09-16')
  const point = state.clockPoints.find((item) => item.id === policy.authorizedPointIds[0])!
  policy.group.methods = ['不存在的舊方式版本']
  assert.equal(groupStatus(state, policy.group, '2026-09-16'), '有效')
  assert.ok(point.methods.includes('GPS 定位'))
  assert.doesNotThrow(() =>
    appendClockEvent(state, {
      employeeId: 'A0012',
      workDate: '2026-09-16',
      action: '上班',
      time: '14:00',
      clockPointId: point.id,
      method: 'GPS 定位',
      devicePassed: true,
      actor: 'A0012',
      at: '2026-09-16T06:00:00Z'
    })
  )
})

test('P-SH06 無公司行事曆可保存草稿，但發布明確阻擋且不改狀態', () => {
  const state = seed()
  const source = resolveAttendancePolicy(state, 'A0012', '2026-09-16').group
  const input: GroupInput = {
    code: 'CALENDAR-GATE',
    name: '行事曆發布門檻驗證',
    familyId: '',
    from: '2026-09-16',
    to: '',
    workMode: source.workMode,
    shift: source.shift,
    locations: [...source.locations],
    methods: [],
    rules: [...source.rules],
    eligible: [...source.eligible],
    calendarId: '',
    weeklyRestDays: [...(source.weeklyRestDays || [])],
    twoDayWeekend: source.twoDayWeekend,
    allowRestDaySchedule: source.allowRestDaySchedule,
    minimumMonthlyRestDays: source.minimumMonthlyRestDays,
    nationalHolidaySeparate: source.nationalHolidaySeparate,
    holidayMode: source.holidayMode,
    flexible: source.flexible,
    flexibleMinutes: source.flexibleMinutes,
    monthlyCorrectionLimit: source.monthlyCorrectionLimit,
    requireWorkLog: source.requireWorkLog,
    note: '只測試草稿發布門檻'
  }
  const id = groupRepository.createDraft(state, input)
  assert.equal(state.groups.find((group) => group.id === id)?.status, 'draft')
  assert.throws(() => groupRepository.publish(state, id), /發布前必須選擇公司行事曆版本/)
  assert.equal(state.groups.find((group) => group.id === id)?.status, 'draft')
})

test('P-SH02 固定班與排班制切換保留各自草稿，保存只寫入所選制度', () => {
  const state = seed()
  const source = resolveAttendancePolicy(state, 'A0012', '2026-09-16').group
  const input: GroupInput = {
    code: 'MODE-SCHEDULED',
    name: '制度切換驗證',
    familyId: '',
    from: '2026-09-16',
    to: '',
    workMode: 'fixed',
    shift: source.shift,
    locations: [...source.locations],
    methods: [...source.methods],
    rules: [...source.rules],
    eligible: [],
    calendarId: source.calendarId,
    weeklyRestDays: [2, 3],
    twoDayWeekend: true,
    allowRestDaySchedule: false,
    minimumMonthlyRestDays: 0,
    nationalHolidaySeparate: true,
    holidayMode: '休息',
    flexible: false,
    flexibleMinutes: 0,
    monthlyCorrectionLimit: 3,
    requireWorkLog: false,
    note: ''
  }
  const drafts = createWorkModeDrafts(input)
  switchGroupWorkMode(input, drafts, 'fixed', 'scheduled')
  input.minimumMonthlyRestDays = 9
  input.eligible = [source.shift]
  switchGroupWorkMode(input, drafts, 'scheduled', 'fixed')
  assert.deepEqual(input.weeklyRestDays, [2, 3])
  input.weeklyRestDays = [1, 4]
  switchGroupWorkMode(input, drafts, 'fixed', 'scheduled')
  assert.equal(input.minimumMonthlyRestDays, 9)
  assert.deepEqual(input.eligible, [source.shift])

  const scheduledId = groupRepository.createDraft(state, normalizeGroupInput(input))
  const savedScheduled = state.groups.find((group) => group.id === scheduledId)!
  assert.equal(savedScheduled.workMode, 'scheduled')
  assert.equal(savedScheduled.minimumMonthlyRestDays, 9)
  assert.deepEqual(savedScheduled.weeklyRestDays, [])

  switchGroupWorkMode(input, drafts, 'scheduled', 'fixed')
  input.code = 'MODE-FIXED'
  const fixedId = groupRepository.createDraft(state, normalizeGroupInput(input))
  const savedFixed = state.groups.find((group) => group.id === fixedId)!
  assert.equal(savedFixed.workMode, 'fixed')
  assert.deepEqual(savedFixed.weeklyRestDays, [1, 4])
  assert.equal(savedFixed.minimumMonthlyRestDays, 0)
  assert.deepEqual(savedFixed.eligible, [])
})

test('A02/A03 打卡點直接連到有效逐人指派，結束日後不可沿用', () => {
  const state = seed()
  const policy = resolveAttendancePolicy(state, 'A0012', '2026-09-16')
  assert.deepEqual(policy.authorizedPointIds, ['L1'])
  state.assignmentEnds.push({
    assignmentId: policy.assignmentId,
    to: '2026-09-17',
    at: '2026-09-16T12:00:00Z',
    reason: '換版'
  })
  assert.throws(() => resolveAttendancePolicy(state, 'A0012', '2026-09-17'), /沒有有效值班/)
})

test('A04 固定休息日以群組單一來源判斷週二與週三', () => {
  const state = seed()
  const group = resolveAttendancePolicy(state, 'A0007', '2026-09-14').group
  group.weeklyRestDays = [2, 3]
  assert.equal(resolveAttendancePolicy(state, 'A0007', '2026-09-15').isWorkday, false)
  assert.equal(resolveAttendancePolicy(state, 'A0007', '2026-09-16').isWorkday, false)
  assert.equal(resolveAttendancePolicy(state, 'A0007', '2026-09-17').isWorkday, true)
})

test('A05/A06 完全漏卡可申請指定卡別時間，核定與原始事件分存', () => {
  const state = seed()
  const request = createClockCorrection(
    state,
    {
      employeeId: 'A0012',
      workDate: '2026-09-16',
      action: '下班',
      requestedTime: '23:05',
      reason: '設備中斷',
      attachments: ['設備截圖.png']
    },
    '2026-09-16T23:10:00Z'
  )
  assert.equal(state.clockEvents.length, 0)
  decideClockCorrection(state, request.id, true, '主管確認', 'hr-001', '2026-09-17T01:00:00Z')
  assert.equal(request.approvedTime, '23:05')
  assert.equal(state.clockEvents.length, 0)
  assert.equal(request.reviewer, 'hr-001')
})

test('A06/A07 每張上下班卡各保存點與方式，時間與授權分開判斷', () => {
  const state = seed()
  const first = appendClockEvent(state, {
    employeeId: 'A0012',
    workDate: '2026-09-16',
    action: '上班',
    time: '14:40',
    clockPointId: 'L1',
    method: 'GPS 定位',
    devicePassed: true,
    actor: 'A0012',
    at: '2026-09-16T06:40:00Z'
  })
  const second = appendClockEvent(state, {
    employeeId: 'A0012',
    workDate: '2026-09-16',
    action: '下班',
    time: '22:30',
    clockPointId: 'L1',
    method: 'GPS 定位',
    devicePassed: false,
    actor: 'A0012',
    at: '2026-09-16T14:30:00Z'
  })
  assert.match(first.scheduleResult, /遲到/)
  assert.match(second.scheduleResult, /早退/)
  assert.equal(second.deviceValidation, '未通過')
  assert.notEqual(first.id, second.id)
})

test('A08 請假核准扣額度，撤銷返還且正常班表重疊不阻擋', () => {
  const state = seed()
  state.schedule.push({
    employee: 'A0012',
    date: '2026-09-20',
    shift: 'S2',
    name: '客服晚班',
    status: '已發布'
  })
  reviewLeaveRequest(state, 'LR-001', true, '附件與額度確認', '2026-09-17T02:00:00Z')
  const request = state.leaveRequests.find((item) => item.id === 'LR-001')!
  assert.equal(request.status, '已核准')
  assert.equal(
    state.leaveLedger
      .filter((item) => item.requestId === request.id)
      .reduce((sum, item) => sum + item.hours, 0),
    -8
  )
  withdrawLeaveRequest(state, request.id, '行程取消', 'hr-001', '2026-09-18T02:00:00Z')
  assert.equal(
    state.leaveLedger
      .filter((item) => item.requestId === request.id)
      .reduce((sum, item) => sum + item.hours, 0),
    0
  )
})

test('A09 後台直接排班套用有效指派、資格、重複與月結驗證', () => {
  const state = seed()
  state.workdayClosedPeriods.push({ from: '2026-09-20', to: '2026-09-21', source: '測試月結' })
  assert.throws(
    () => hrRepository.addShift(state, { employee: 'A0012', date: '2026-09-20', shift: 'S2' }),
    /月結/
  )
  hrRepository.addShift(state, { employee: 'A0012', date: '2026-09-21', shift: 'S2' })
  assert.throws(
    () => hrRepository.addShift(state, { employee: 'A0012', date: '2026-09-21', shift: 'S2' }),
    /重複/
  )
})

test('A10 日誌三欄附件與代理操作者共用下班及重複限制', () => {
  const state = seed()
  appendClockEvent(state, {
    employeeId: 'A0012',
    workDate: '2026-09-16',
    action: '下班',
    time: '23:00',
    clockPointId: 'L1',
    method: 'GPS 定位',
    devicePassed: true,
    actor: 'A0012',
    at: '2026-09-16T15:00:00Z'
  })
  assert.throws(
    () =>
      submitStructuredWorkLog(
        state,
        {
          employeeId: 'A0012',
          date: '2026-09-16',
          completed: '完成客服交接',
          actor: 'hr-001'
        },
        '2026-09-16T15:05:00Z'
      ),
    /代填原因/
  )
  const log = submitStructuredWorkLog(
    state,
    {
      employeeId: 'A0012',
      date: '2026-09-16',
      completed: '完成客服交接',
      issues: '設備延遲',
      nextStep: '明日追蹤',
      attachments: ['a.pdf', 'b.png'],
      actor: 'hr-001',
      proxyReason: '員工裝置故障'
    },
    '2026-09-16T15:05:00Z'
  )
  assert.deepEqual(
    [log.completed, log.issues, log.nextStep, log.attachments?.length, log.actor],
    ['完成客服交接', '設備延遲', '明日追蹤', 2, 'hr-001']
  )
  assert.throws(
    () =>
      submitStructuredWorkLog(
        state,
        {
          employeeId: 'A0012',
          date: '2026-09-16',
          completed: '重複',
          actor: 'A0012'
        },
        '2026-09-16T15:06:00Z'
      ),
    /不可重複/
  )
})

test('A12 補卡按卡次計算，待審與核准占額、駁回不占額', () => {
  const state = seed()
  const first = createClockCorrection(
    state,
    {
      employeeId: 'A0012',
      workDate: '2026-09-16',
      action: '上班',
      requestedTime: '14:00',
      reason: '網路中斷',
      attachments: []
    },
    '2026-09-16T06:05:00Z'
  )
  assert.equal(correctionUsage(state, 'A0012', '2026-09').used, 1)
  decideClockCorrection(state, first.id, false, '證明不足', 'hr', '2026-09-16T07:00:00Z')
  assert.equal(correctionUsage(state, 'A0012', '2026-09').used, 0)
})

test('A15 CIDR 使用遮罩而非字串前綴', () => {
  assert.equal(ipv4InRange('10.10.8.200', '10.10.8.128/25'), true)
  assert.equal(ipv4InRange('10.10.8.25', '10.10.8.128/25'), false)
  assert.equal(ipv4InRange('10.10.80.1', '10.10.8.0/24'), false)
})

test('MIG-08 第六版升第七版只新增契約陣列並保留既有紀錄', () => {
  const state = seed()
  const before = structuredClone(state.attendance)
  state.schemaVersion = 6
  delete (state as Partial<typeof state>).clockEvents
  delete (state as Partial<typeof state>).clockCorrections
  delete (state as Partial<typeof state>).leaveLedger
  const migrated = migrateHrState(state)
  assert.equal(migrated.schemaVersion, 7)
  assert.deepEqual(migrated.attendance, before)
  assert.ok(
    Array.isArray(migrated.clockEvents) &&
      Array.isArray(migrated.clockCorrections) &&
      Array.isArray(migrated.leaveLedger)
  )
})
