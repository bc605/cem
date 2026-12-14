import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { seed } from '../src/mock/hr'
import { migrateHrState } from '../src/api/hr/migration'
import {
  addManualClock,
  autoConfirmProbation,
  canSubmitWorkLog,
  recordEmployeeClock,
  reviewLeaveRequest,
  reviewClockCorrection,
  resolveAttendanceDisplay,
  reviewScheduleRequest,
  submitClockCorrection,
  submitEmployeeWorkLog,
  submitScheduleRequest,
  submitWorkLog,
  testClockPoint,
  validateEmergencyContact,
  validateShiftPolicy
} from '../src/api/hr/proto11'
import { resolveShiftTime } from '../src/api/hr/time-settings'

test('EMP-05 緊急聯絡姓名與電話分欄遷移並共同驗證', () => {
  const state = seed()
  assert.ok(state.employees.every((employee) => employee.emergencyContact === ''))
  assert.ok(
    state.employees.every(
      (employee) => employee.emergencyContactName && employee.emergencyContactPhone
    )
  )
  assert.throws(() => validateEmergencyContact({ emergencyContactName: '王小明' }), /同時填寫/)
  assert.throws(
    () =>
      validateEmergencyContact({ emergencyContactName: '王小明', emergencyContactPhone: 'abc' }),
    /格式/
  )
})

test('EMP-06 到期自動轉正只產生一筆不可變系統事件', () => {
  const state = seed()
  const employee = state.employees.find((item) => item.id === 'A0007')!
  employee.employmentStage = '試用'
  employee.probationEndDate = '2026-10-01'
  autoConfirmProbation(state, '2026-10-01')
  autoConfirmProbation(state, '2026-10-02')
  assert.equal(employee.employmentStage, '正式')
  assert.equal(employee.probationEndDate, '')
  assert.equal(
    state.employmentEvents.filter((item) => item.id === 'auto-confirm-A0007-2026-10-01').length,
    1
  )
})

test('SET-01 值班規則驗證週休、彈性、補卡上限與打卡點', () => {
  const group = structuredClone(seed().groups[0])
  validateShiftPolicy(group)
  group.twoDayWeekend = true
  group.weeklyRestDays = [0]
  assert.throws(() => validateShiftPolicy(group), /兩個休息日/)
  group.weeklyRestDays = [0, 6]
  group.flexible = false
  group.flexibleMinutes = 30
  assert.throws(() => validateShiftPolicy(group), /必須為 0/)
})

test('SET-02 GPS、IP、SSID 打卡點有真實成功與失敗比對', () => {
  const [gps, ip, ssid] = seed().clockPoints
  assert.equal(testClockPoint(gps, { latitude: 25.0331, longitude: 121.5655 }).passed, true)
  assert.equal(testClockPoint(gps, { latitude: 24, longitude: 120 }).passed, false)
  assert.equal(testClockPoint(ip, { ip: '10.10.8.25' }).passed, true)
  assert.equal(testClockPoint(ssid, { ssid: 'UNKNOWN' }).passed, false)
})

test('ATT-03 下月逐日排休審核前不入正式休息安排，核准後一次寫入且不扣特休', () => {
  const state = seed()
  state.schedule = []
  state.scheduleRequests = []
  submitScheduleRequest(
    state,
    {
      id: 'request-test',
      employeeId: 'A0012',
      month: '2026-10',
      requestType: 'rest',
      days: [
        { date: '2026-10-03', kind: 'rest' },
        { date: '2026-10-05', kind: 'rest' }
      ],
      reason: '下月排休',
      status: '待審核',
      opinion: '',
      decidedAt: ''
    },
    '2026-09-16'
  )
  assert.equal(state.schedule.length, 0)
  assert.throws(
    () => reviewScheduleRequest(state, 'request-test', true, '', '2026-09-16T10:00:00Z'),
    /意見/
  )
  reviewScheduleRequest(state, 'request-test', true, '核准輪班', '2026-09-16T10:00:00Z')
  assert.equal(state.schedule.length, 2)
  assert.ok(state.schedule.every((item) => item.shift === 'REST'))
  assert.equal(state.leaveLedger.filter((item) => item.requestId === 'request-test').length, 0)
})

test('ATT-04 人工打卡保留原因、操作者與獨立修改紀錄', () => {
  const state = seed()
  const before = state.attendance.length
  addManualClock(
    state,
    {
      employeeId: 'A0012',
      date: '2026-09-16',
      clockIn: '09:00',
      clockOut: '18:00',
      reason: '設備故障'
    },
    '2026-09-16T18:10:00Z'
  )
  assert.equal(state.attendance.length, before + 1)
  assert.equal(state.attendance[0].source, '人工新增')
  assert.match(state.attendance[0].history?.[0] || '', /設備故障/)
  assert.equal(state.changeRecords[0].entity, '打卡')
})

test('ATT-04 單張人工打卡可新增，空白或錯誤時間不得留下半筆事件', () => {
  const state = seed()
  const input = {
    employeeId: 'A0012',
    date: '2026-09-16',
    clockIn: '09:03',
    clockOut: '',
    reason: '設備異常，管理端依回報新增'
  }
  const before = state.clockEvents.length
  assert.throws(
    () => addManualClock(state, { ...input, clockIn: '' }, '2026-09-16T09:10:00Z'),
    /打卡時間/
  )
  assert.throws(
    () => addManualClock(state, { ...input, clockOut: '25:99' }, '2026-09-16T09:10:00Z'),
    /打卡時間格式/
  )
  assert.equal(state.clockEvents.length, before)
  addManualClock(state, input, '2026-09-16T09:10:00Z')
  assert.equal(state.clockEvents.length, before + 1)
  assert.equal(state.clockEvents.at(-1)?.action, '上班')
  assert.equal(state.clockEvents.at(-1)?.source, '人工新增')
})

test('ATT-05 日誌依個別有效值班規則開放或阻擋', () => {
  const state = seed()
  assert.equal(canSubmitWorkLog(state, 'A0012', '2026-09-16'), true)
  assert.equal(canSubmitWorkLog(state, 'A0007', '2026-09-16'), false)
  assert.throws(
    () => submitWorkLog(state, { employeeId: 'A0007', date: '2026-09-16', content: '不應成功' }),
    /未要求工作日誌/
  )
  recordEmployeeClock(
    state,
    {
      employeeId: 'A0012',
      date: '2026-09-16',
      time: '14:00',
      action: '上班',
      clockPointId: 'L1',
      method: 'GPS 定位',
      passed: true
    },
    '2026-09-16T14:00:00Z'
  )
  recordEmployeeClock(
    state,
    {
      employeeId: 'A0012',
      date: '2026-09-16',
      time: '23:00',
      action: '下班',
      clockPointId: 'L1',
      method: 'GPS 定位',
      passed: true
    },
    '2026-09-16T23:00:00Z'
  )
  submitWorkLog(state, { employeeId: 'A0012', date: '2026-09-16', content: '完成交接' })
  assert.equal(state.changeRecords[0].entity, '工作日誌')
})

test('IA 舊網址只轉址且員工主檔沒有獨立帳號分頁', () => {
  const routes = readFileSync(new URL('../src/router/modules/hr.ts', import.meta.url), 'utf8')
  const profile = readFileSync(
    new URL('../src/views/hr/employee-profile/index.vue', import.meta.url),
    'utf8'
  )
  assert.match(routes, /redirect: '\/hr\/people\/employees'/)
  assert.match(routes, /title: '出勤設定'/)
  assert.match(routes, /title: '假別審核'/)
  assert.doesNotMatch(profile, /label="帳號與權限"/)
  assert.match(profile, /<HrPersonAccount :employee-id="id"/)
})

test('ATT-06 假別審核需要意見且集中保存前後摘要', () => {
  const state = seed()
  assert.throws(() => reviewLeaveRequest(state, 'LR-001', true, '', '2026-09-16'), /意見/)
  reviewLeaveRequest(state, 'LR-001', true, '額度與附件已確認', '2026-09-16T09:00:00Z')
  assert.equal(state.leaveRequests[0].status, '已核准')
  assert.deepEqual(
    [state.changeRecords[0].before, state.changeRecords[0].after],
    ['待審核', '已核准']
  )
})

test('SET-05 舊值班摘要可重現時間、休息與固定休息日，刷新解析不退化', () => {
  const state = seed()
  const legacy = state.settings.find((item) => item.id === 'S1')!
  const first = resolveShiftTime(legacy)
  const refreshed = resolveShiftTime(JSON.parse(JSON.stringify(legacy)))
  assert.equal(first.source, '舊摘要補讀')
  assert.deepEqual(first, refreshed)
  assert.deepEqual(
    [first.time?.start, first.time?.end, first.time?.deductMinutes, first.time?.normalMinutes],
    ['09:00', '18:00', 60, 480]
  )
  assert.deepEqual(first.time?.restdays, [0, 6])
  assert.equal(first.restLabel, '休息扣除 60 分鐘')
  const noRest = resolveShiftTime({ detail: '09:00–18:00 · 遠端班' })
  assert.equal(noRest.restLabel, '歷史資料未記錄休息')
})

test('ATT-07 兩種舊打卡從原始與補登文字顯示時間且缺欄位有明確說明', () => {
  const state = seed()
  const first = resolveAttendanceDisplay(state, state.attendance[0])
  const second = resolveAttendanceDisplay(state, state.attendance[1])
  assert.deepEqual([first.clockIn, first.clockOut, first.source], ['09:02', '18:05', '補登'])
  assert.deepEqual([second.clockIn, second.clockOut, second.source], ['09:00', '18:01', '補登'])
  for (const row of [first, second]) {
    assert.notEqual(row.pointName, '')
    assert.notEqual(row.method, '')
    assert.match(row.validation, /歷史資料未記錄|符合|超出/)
    assert.ok(row.history.length >= 2)
  }
  assert.deepEqual(
    resolveAttendanceDisplay(state, JSON.parse(JSON.stringify(state.attendance[0]))),
    first
  )
})

test('ATT-08 員工前台依序上班、補卡、下班、工作日誌，後台保留原始與審核歷程', () => {
  const state = seed()
  const input = {
    employeeId: 'A0012',
    date: '2026-09-16',
    clockPointId: 'L1',
    method: 'GPS 定位' as const
  }
  recordEmployeeClock(
    state,
    { ...input, time: '14:02', action: '上班', passed: false },
    '2026-09-16T14:02:00Z'
  )
  const row = state.attendance.find(
    (item) => item.employee === input.employeeId && item.date === input.date
  )!
  assert.equal(row.status, '異常')
  assert.equal(row.raw, '14:02 上班')
  submitClockCorrection(
    state,
    { employeeId: input.employeeId, date: input.date, reason: '網路驗證異常' },
    '2026-09-16T14:04:00Z'
  )
  assert.equal(row.status, '待補卡審核')
  reviewClockCorrection(state, row.id, true, '已向主管確認', '2026-09-16T14:10:00Z')
  assert.equal(row.status, '補卡已核准')
  recordEmployeeClock(
    state,
    { ...input, time: '23:03', action: '下班', passed: true },
    '2026-09-16T23:03:00Z'
  )
  assert.match(row.raw, /14:02 上班；23:03 下班/)
  submitEmployeeWorkLog(state, {
    employeeId: input.employeeId,
    date: input.date,
    content: '已完成工作：客服交接\n遇到的問題：無\n下一步：追蹤回覆',
    attachment: 'handoff.pdf'
  })
  assert.equal(state.workLogs[0].date, input.date)
  assert.equal(state.changeRecords[0].entity, '工作日誌')
})

test('DASH-02 儀錶板與員工前台均有目前值班人員及個人流程入口', () => {
  const dashboard = readFileSync(
    new URL('../src/views/hr/dashboard/index.vue', import.meta.url),
    'utf8'
  )
  const portal = readFileSync(
    new URL('../src/views/employee/attendance/index.vue', import.meta.url),
    'utf8'
  )
  assert.match(dashboard, /目前值班人員/)
  assert.match(dashboard, /item\.clockIn && !item\.clockOut/)
  assert.match(portal, /上班打卡/)
  assert.match(portal, /申請補卡/)
  assert.match(portal, /已完成工作（必填）/)
})

test('MIG-07 第七版資料重載不降版且不刪除既有資料', () => {
  const state = seed()
  const before = JSON.parse(JSON.stringify(state))
  state.schemaVersion = 7
  const recovered = migrateHrState(state)
  assert.equal(recovered.schemaVersion, 7)
  assert.deepEqual(recovered.employees, before.employees)
  assert.deepEqual(recovered.organizations, before.organizations)
  assert.deepEqual(recovered.attendance, before.attendance)
})
