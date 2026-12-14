import { groupStatus, resolveGroup } from './groups'
import type { Employee, HrState as State } from '@/types/hr'
import { requireSetting, resolveEmployee, validatePeriod } from './effective-period'
export type { Employee, Setting, HrState as State } from '@/types/hr'
export { seed } from '@/mock/hr'
export function validateAssignment(s: State, e: Employee) {
  validatePeriod(e.from, e.to)
  if (!['fixed', 'scheduled'].includes(e.workMode)) throw Error('請明確選擇固定班或排班制')
  if (!e.name.trim() || !e.dept.trim() || !e.from) throw Error('請填寫姓名、部門與生效日期')
  for (const [key, kind] of [
    ['shift', '班別範本'],
    ['location', '打卡地點'],
    ['method', '打卡方式'],
    ['leave', '假別規則'],
    ['pay', '薪資項目']
  ] as const) {
    if (key === 'pay' && !e.pay) continue // New HR records await explicit payroll assignment.
    requireSetting(s, e[key], e.from, kind)
  }
  for (const id of e.eligible) requireSetting(s, id, e.from, '班別範本')
  if (!Number.isFinite(e.salary) || e.salary < 0) throw Error('薪資必須為非負數')
}
export function approve(s: State, id: string) {
  if (s.closed) throw Error('出勤已月結')
  const r = s.attendance.find((x) => x.id === id)
  if (!r || r.status !== '待審核') throw Error('此申請無法重複核准')
  r.status = '已核准'
  r.decision = r.request
}
export function closeAttendance(s: State) {
  if (s.attendance.some((x) => x.status !== '已核准')) throw Error('尚有未解出勤異常，無法月結')
  s.closed = true
}
export function snapshot(s: State) {
  if (!s.closed) throw Error('請先完成出勤月結')
  if (s.payroll.length) throw Error('本期已結算，請保留原快照')
  for (const employee of s.employees) {
    const e = resolveEmployee(s, employee.id, '2026-09-30')
    if (e?.status === '在職') requireSetting(s, e.pay, '2026-09-30', '薪資項目')
  }
  const rows = s.employees
    .map((e) => resolveEmployee(s, e.id, '2026-09-30'))
    .filter((e): e is Employee => !!e)
    .filter((e) => e.status === '在職')
    .map((e) => ({
      id: e.id,
      name: e.name,
      base: e.salary,
      adjustment: s.adjustments[e.id] || 0,
      total: e.salary + (s.adjustments[e.id] || 0)
    }))
  if (rows.some((r) => !Number.isFinite(r.total) || r.total < 0)) throw Error('請檢查調整金額')
  s.payroll.push({
    id: 'PR-202609-001',
    at: new Date().toISOString(),
    rows,
    total: rows.reduce((a, b) => a + b.total, 0)
  })
}
export function publish(s: State) {
  if (!s.schedule.length) throw Error('請先加入至少一筆班表')
  if (s.schedule.every((x) => x.status === '已發布')) throw Error('班表已發布')
  for (const row of s.schedule.filter((x) => x.status === '草稿')) {
    if (
      s.schemaVersion >= 3 &&
      groupStatus(s, resolveGroup(s, row.employee, row.date), row.date) !== '有效'
    )
      throw Error('此日群組無效；未發布，請檢查群組指派')
    const e = resolveEmployee(s, row.employee, row.date)
    if (e?.workMode === 'fixed') throw Error('固定班員工不可發布排班')
    if (!e || e.status !== '在職' || e.from > row.date || !e.eligible.includes(row.shift))
      throw Error('人員不具此值班的有效選班資格')
    requireSetting(s, row.shift, row.date, '班別範本')
  }
  s.schedule.forEach((x) => (x.status = '已發布'))
  s.notices.push({
    at: new Date().toISOString(),
    text: '2026 年 9 月班表已發布',
    recipients: [...new Set(s.schedule.map((x) => x.employee))]
  })
}
