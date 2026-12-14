import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { cloneRecord } from '../src/api/hr/clone'
import { seed } from '../src/mock/hr'
import {
  currentWorkdays,
  previewWorkdays,
  saveWorkdays,
  validateWorkdayStorage
} from '../src/api/hr/workdays'
import {
  calculateShift,
  createCalendarSetting,
  createTimeSetting,
  taipeiInstant
} from '../src/api/hr/time-settings'
import {
  standardTime,
  timeVersion,
  calendarVersion,
  attachWorkdayGroup,
  workdayFixture
} from './hr-workday-fixture'
import { groupRepository } from '../src/api/hr/groups'
import { migrateHrState } from '../src/api/hr/migration'
import { hrLoadError, hrSerializer } from '../src/api/hr/persistence'
import { useHrStore } from '../src/store/modules/hr'
import type { HrState, WorkdayQuery } from '../src/types/hr'
const query = (from = '2026-09-07', to = from, employees = ['A0007']): WorkdayQuery => ({
  from,
  to,
  employees
})
const save = (s: HrState, q: WorkdayQuery) => saveWorkdays(s, previewWorkdays(s, q), q, 'hr')

test('WD-01 固定週一至五09–18扣一小時為480；週末不產生；公司時區不受執行環境影響', () => {
  const { s } = workdayFixture(),
    q = query('2026-09-07', '2026-09-13'),
    p = previewWorkdays(s, q)
  assert.equal(p.rows.filter((r) => r.category === '新增').length, 5)
  assert.equal(p.rows.filter((r) => r.category === '休息／放假').length, 2)
  assert.equal(p.rows[0].candidate!.minutes, 480)
  assert.equal(p.rows[0].candidate!.expectedStart, '2026-09-07T01:00:00.000Z')
  assert.equal(p.rows[0].candidate!.expectedEnd, '2026-09-07T10:00:00.000Z')
  save(s, q)
  assert.equal(s.expectedWorkdays.length, 5)
  validateWorkdayStorage(s)
})
test('WD-02 週三放假依開關覆蓋或保留週規則，判斷來源明示', () => {
  const { s, timeId } = workdayFixture(),
    cal = calendarVersion(s, [{ date: '2026-09-16', type: 'holiday', description: '公司示範休假' }])
  attachWorkdayGroup(s, timeId, cal, '2026-09-15')
  let p = previewWorkdays(s, query('2026-09-16'))
  assert.equal(p.rows[0].category, '休息／放假')
  assert.match(p.rows[0].reason, /行事曆放假/)
  const time = timeVersion(s, { observeHolidays: false })
  attachWorkdayGroup(s, time, cal, '2026-09-16')
  p = previewWorkdays(s, query('2026-09-16'))
  assert.equal(p.rows[0].candidate!.minutes, 480)
  assert.match(p.rows[0].reason, /忽略放假/)
})
test('WD-03 週六指定工作日優先於休息星期', () => {
  const { s, timeId } = workdayFixture(),
    cal = calendarVersion(s, [{ date: '2026-09-19', type: 'work', description: '公司補班示範' }])
  attachWorkdayGroup(s, timeId, cal, '2026-09-15')
  const p = previewWorkdays(s, query('2026-09-19'))
  assert.equal(p.rows[0].category, '新增')
  assert.match(p.rows[0].reason, /指定工作日/)
})
test('WD-04 重複產生全不變，主紀錄與修訂及稽核筆數都不增加', () => {
  const { s } = workdayFixture(),
    q = query('2026-09-07', '2026-09-11')
  save(s, q)
  const before = cloneRecord(s),
    p = previewWorkdays(s, q)
  assert.ok(p.rows.every((r) => r.category === '不變'))
  assert.equal(saveWorkdays(s, p, q, 'hr'), 0)
  assert.deepEqual(s, before)
})
test('WD-05 9/15換版前後各解析正確來源與工時', () => {
  const { s, calendarId, groupId } = workdayFixture(),
    time = timeVersion(s, { end: '17:00', clockTo: '17:00' }),
    next = attachWorkdayGroup(s, time, calendarId, '2026-09-15')
  const p = previewWorkdays(s, query('2026-09-14', '2026-09-15'))
  assert.equal(p.rows[0].candidate!.groupId, groupId)
  assert.equal(p.rows[0].candidate!.minutes, 480)
  assert.equal(p.rows[1].candidate!.groupId, next)
  assert.equal(p.rows[1].candidate!.minutes, 420)
})
test('WD-06 缺群組、時間、行事曆與過期原子具體錯誤，不當零工時或部分保存', () => {
  const { s, calendarId } = workdayFixture(),
    q = query('2026-09-07', '2026-09-08', ['A0007', 'A0018'])
  let p = previewWorkdays(s, q)
  assert.ok(p.rows.some((r) => r.reason.includes('缺結構化時間')))
  const before = cloneRecord(s)
  assert.throws(() => saveWorkdays(s, p, q, 'hr'), /整批未保存/)
  assert.deepEqual(s, before)
  s.groupAssignments = s.groupAssignments.filter((a) => a.employeeId !== 'A0018')
  p = previewWorkdays(s, query('2026-09-07', '2026-09-07', ['A0018']))
  assert.match(p.rows[0].reason, /無主要群組/)
  s.settings.find((x) => x.id === calendarId)!.to = '2026-09-08'
  p = previewWorkdays(s, query('2026-09-08'))
  assert.match(p.rows[0].reason, /已失效/)
  const missing = workdayFixture()
  delete missing.s.groups.find((g) => g.id === missing.groupId)!.calendarId
  assert.match(previewWorkdays(missing.s, query()).rows[0].reason, /缺公司行事曆/)
})
test('WD-07 月結及未月結同批有鎖定則全拒絕，改選未月結可保存，原薪資出勤不變', () => {
  const { s } = workdayFixture()
  save(s, query('2026-09-30'))
  s.closed = true
  const cal = calendarVersion(s),
    time = timeVersion(s, { end: '17:00', clockTo: '17:00' })
  attachWorkdayGroup(s, time, cal, '2026-09-15')
  const q = query('2026-09-30', '2026-10-01'),
    p = previewWorkdays(s, q),
    before = cloneRecord(s)
  assert.equal(p.rows[0].category, '已鎖定')
  assert.equal(p.rows[1].category, '新增')
  assert.throws(() => saveWorkdays(s, p, q, 'hr'), /整批未保存/)
  assert.deepEqual(s, before)
  save(s, query('2026-10-01'))
  assert.deepEqual(s.payroll, before.payroll)
  assert.deepEqual(s.attendance, before.attendance)
})
test('WD-08 排班制列不適用，既有正式班表不變', () => {
  const { s } = workdayFixture()
  s.schedule.push({
    employee: 'A0012',
    date: '2026-09-08',
    shift: 'S2',
    name: '正式晚班',
    status: '已發布'
  })
  const schedule = cloneRecord(s.schedule),
    q = query('2026-09-08', '2026-09-08', ['A0007', 'A0012']),
    p = previewWorkdays(s, q)
  assert.equal(p.rows[1].category, '不適用')
  saveWorkdays(s, p, q, 'hr')
  assert.equal(s.expectedWorkdays.length, 1)
  assert.deepEqual(s.schedule, schedule)
})
test('WD-09 時間／休息超界重疊阻擋發布，固定扣除與有薪休息計算正確', () => {
  const s = seed(),
    before = cloneRecord(s),
    input = { kind: '班別範本', name: '非法時間', detail: '測試', from: '2026-09-01' }
  for (const changes of [
    { end: '08:00' },
    { breaks: [{ start: '08:00', end: '13:00', startOffset: 0 as const, endOffset: 0 as const }] },
    { breaks: [...standardTime().breaks, ...standardTime().breaks] }
  ])
    assert.throws(() => createTimeSetting(s, input, { ...standardTime(), ...changes }), /晚於|休息/)
  assert.deepEqual(s, before)
  assert.equal(
    calculateShift({ ...standardTime(), restMode: 'deduct', breaks: [], deductMinutes: 60 }),
    480
  )
  assert.equal(calculateShift({ ...standardTime(), breaksCounted: true }), 540)
  assert.throws(
    () => calculateShift({ ...standardTime(), restMode: 'deduct', deductMinutes: 600, breaks: [] }),
    /超過/
  )
  assert.throws(() => calculateShift({ ...standardTime(), restdays: [1] }), /同時/)
  assert.throws(
    () =>
      createCalendarSetting(
        s,
        { ...input, kind: '公司行事曆' },
        {
          company: '和光',
          timezone: 'Asia/Taipei',
          exceptions: [{ date: '2026-08-01', type: 'holiday', description: '超界' }]
        }
      ),
    /不在版本期間/
  )
})
test('WD-10 預覽本身不變更資料；薪資角色不能查看或保存工作日，無效輸入不部分保存', () => {
  const { s } = workdayFixture(),
    before = cloneRecord(s)
  previewWorkdays(s, query())
  assert.deepEqual(s, before)
  assert.throws(() => previewWorkdays(s, query('2026-09-20', '2026-09-10')), /起訖/)
  setActivePinia(createPinia())
  const store = useHrStore()
  Object.assign(store.state, s)
  store.setRole('payroll')
  assert.throws(() => store.previewExpected(query()), /無權限/)
  assert.throws(() => store.saveExpected(previewWorkdays(s, query()), query()), /無權限/)
  assert.deepEqual(store.state, before)
})
test('WD-11 工作→放假取消→工作追加不可變修訂，同人同日主紀錄唯一', () => {
  const { s, timeId, calendarId } = workdayFixture(),
    q = query('2026-09-16')
  save(s, q)
  const first = cloneRecord(s.workdayRevisions[0])
  const holiday = calendarVersion(s, [
    { date: '2026-09-16', type: 'holiday', description: '公司休假' }
  ])
  attachWorkdayGroup(s, timeId, holiday, '2026-09-15')
  let p = previewWorkdays(s, q)
  assert.match(p.rows[0].reason, /待取消應出勤/)
  saveWorkdays(s, p, q, 'hr')
  assert.equal(currentWorkdays(s)[0].outcome, 'rest')
  assert.equal(s.expectedWorkdays.length, 1)
  assert.equal(s.workdayRevisions.length, 2)
  save(s, q)
  assert.equal(s.workdayRevisions.length, 2)
  attachWorkdayGroup(s, timeId, calendarId, '2026-09-16')
  p = previewWorkdays(s, q)
  assert.equal(p.rows[0].category, '待更新')
  saveWorkdays(s, p, q, 'hr')
  assert.equal(currentWorkdays(s)[0].outcome, 'work')
  assert.equal(s.expectedWorkdays.length, 1)
  assert.equal(s.workdayRevisions.length, 3)
  assert.deepEqual(s.workdayRevisions[0], first)
  validateWorkdayStorage(s)
  assert.deepEqual(migrateHrState(s), s)
})
test('WD-12 預覽後來源、選取日期或月結改變皆拒絕過期預覽且全批不變', () => {
  for (const change of ['source', 'query', 'close']) {
    const { s, calendarId } = workdayFixture(),
      q = query('2026-09-16'),
      p = previewWorkdays(s, q)
    if (change === 'source')
      attachWorkdayGroup(
        s,
        timeVersion(s, { end: '17:00', clockTo: '17:00' }),
        calendarId,
        '2026-09-15'
      )
    if (change === 'close') s.closed = true
    const before = cloneRecord(s)
    assert.throws(
      () => saveWorkdays(s, p, change === 'query' ? query('2026-09-17') : q, 'hr'),
      /預覽已過期/
    )
    assert.deepEqual(s, before)
  }
})
test('跨日只預覽跨度，不保存工作日；既有來源轉排班不能偷偷取消', () => {
  const { s, calendarId } = workdayFixture(),
    time = timeVersion(s, {
      start: '22:00',
      end: '06:00',
      endOffset: 1,
      clockFrom: '22:00',
      clockTo: '06:00',
      clockToOffset: 1,
      breaks: []
    })
  attachWorkdayGroup(s, time, calendarId, '2026-09-15')
  const q = query('2026-09-16'),
    p = previewWorkdays(s, q)
  assert.equal(p.rows[0].category, '不適用')
  assert.match(p.rows[0].reason, /跨日班次目前只提供預覽，不會產生月結資料/)
  assert.equal(p.rows[0].candidate!.minutes, 480)
  saveWorkdays(s, p, q, 'hr')
  assert.equal(s.expectedWorkdays.length, 0)
  assert.equal(taipeiInstant('2026-09-16', '06:00', 1), '2026-09-16T22:00:00.000Z')
  const f = workdayFixture()
  save(f.s, q)
  const scheduled = f.s.groups.find((g) => g.workMode === 'scheduled')!
  groupRepository.replaceAssignment(
    f.s,
    { employeeId: 'A0007', groupId: scheduled.id, from: '2026-09-15', to: '' },
    '轉排班'
  )
  const invalid = previewWorkdays(f.s, q)
  assert.equal(invalid.rows[0].category, '錯誤')
  assert.match(invalid.rows[0].reason, /仍保留待處理/)
})
test('v3→v4 不猜舊時間且保留快照；壞修訂鏈、鎖定期間與未知版本拒絕且不覆寫', () => {
  const old = seed()
  old.schemaVersion = 3
  old.closed = true
  const before = cloneRecord(old),
    next = migrateHrState(old)
  assert.deepEqual(old, before)
  assert.equal(next.schemaVersion, 7)
  assert.ok(next.workdayClosedPeriods.length)
  assert.deepEqual(next.groups, old.groups)
  assert.equal(next.settings[0].time, undefined)
  const { s } = workdayFixture()
  save(s, query())
  const badStates: HrState[] = []
  let bad = cloneRecord(s)
  bad.expectedWorkdays[0].currentRevisionId = 'missing'
  badStates.push(bad)
  bad = cloneRecord(s)
  bad.expectedWorkdays.push({ ...bad.expectedWorkdays[0], id: 'duplicate' })
  badStates.push(bad)
  bad = cloneRecord(s)
  bad.workdayRevisions[0].employeeId = 'A0024'
  badStates.push(bad)
  bad = cloneRecord(s)
  bad.workdayRevisions[0].priorRevisionId = 'missing'
  badStates.push(bad)
  bad = cloneRecord(s)
  bad.workdayClosedPeriods.push({ from: 'bad', to: '', source: 'invalid' })
  badStates.push(bad)
  bad = cloneRecord(s)
  Object.assign(bad, { schemaVersion: 99 })
  badStates.push(bad)
  for (const invalid of badStates) {
    const raw = JSON.stringify({ state: invalid })
    assert.throws(() => hrSerializer.deserialize(raw))
    assert.ok(hrLoadError.value)
    assert.throws(() => hrSerializer.serialize({ state: seed() }))
    assert.equal(JSON.stringify({ state: invalid }), raw)
    hrSerializer.deserialize(JSON.stringify({ state: s }))
  }
  assert.throws(() => currentWorkdays(badStates[0]), /currentRevision/)
})
