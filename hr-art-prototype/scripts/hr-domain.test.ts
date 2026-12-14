import { seedLegacy as seed } from '../src/mock/hr'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approve, closeAttendance, snapshot, publish } from '../src/api/hr/domain'
import { hrRepository, cloneRecord } from '../src/api/hr/repository'

test('共用設定不自動套用；逐人設定保留前後版本且不改動其他人', () => {
  const s = seed(),
    before = cloneRecord(s.employees)
  hrRepository.createSetting(s, {
    kind: '班別範本',
    name: 'SEO 遠端日班 v2',
    detail: '遠端固定班示範',
    from: '2026-09-01'
  })
  assert.deepEqual(s.employees, before)
  hrRepository.saveEmployee(s, { ...s.employees[0], shift: s.settings.at(-1)!.id })
  assert.equal(s.assignments.length, 1)
  assert.equal(s.assignments[0].before.shift, before[0].shift)
  assert.deepEqual(s.employees.slice(1), before.slice(1))
})
test('未生效設定與使用中停用皆被阻擋', () => {
  const s = seed()
  hrRepository.createSetting(s, {
    kind: '班別範本',
    name: '未來班別',
    detail: '測試',
    from: '2026-10-01'
  })
  assert.throws(
    () => hrRepository.saveEmployee(s, { ...s.employees[0], shift: s.settings.at(-1)!.id }),
    /尚未生效/
  )
  assert.throws(() => hrRepository.disableSetting(s, 'S1'), /仍有人員/)
})
test('補卡核定保留原始事件並阻擋重複核准；月結拒絕未解異常', () => {
  const s = seed(),
    raw = s.attendance.map((x) => x.raw)
  assert.throws(() => closeAttendance(s), /未解/)
  approve(s, 'C1')
  assert.throws(() => approve(s, 'C1'), /重複/)
  approve(s, 'C2')
  closeAttendance(s)
  assert.equal(s.closed, true)
  assert.deepEqual(
    s.attendance.map((x) => x.raw),
    raw
  )
})
test('班表必須具個人資格，發布後不可刪除且通知保存收件人', () => {
  const s = seed()
  assert.throws(
    () => hrRepository.addShift(s, { employee: 'A0007', date: '2026-09-08', shift: 'S1' }),
    /資格/
  )
  hrRepository.addShift(s, { employee: 'A0012', date: '2026-09-08', shift: 'S2' })
  assert.throws(
    () => hrRepository.addShift(s, { employee: 'A0012', date: '2026-09-08', shift: 'S2' }),
    /重複/
  )
  publish(s)
  assert.deepEqual(s.notices[0].recipients, ['A0012'])
  assert.throws(() => hrRepository.removeShift(s, 0), /只能移除草稿/)
  assert.throws(() => publish(s), /已發布/)
})
test('薪資快照要求月結，重跑受阻，調薪不回寫既有快照', () => {
  const s = seed()
  assert.throws(() => snapshot(s), /月結/)
  approve(s, 'C1')
  approve(s, 'C2')
  closeAttendance(s)
  s.adjustments.A0007 = 500
  snapshot(s)
  const saved = cloneRecord(s.payroll[0])
  hrRepository.saveEmployee(s, { ...s.employees[0], salary: 60000 })
  assert.deepEqual(s.payroll[0], saved)
  assert.equal(saved.total, 170500)
  assert.throws(() => snapshot(s), /已結算/)
})
