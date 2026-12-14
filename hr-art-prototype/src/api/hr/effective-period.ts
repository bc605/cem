import { resolveGroup, groupStatus } from './groups'
import type { Employee, HrState, Setting } from '@/types/hr'

export function isDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  )
}
/** Date-only intervals use [from, to); blank to means no specified expiry. */
export function validatePeriod(from: string, to: string): void {
  if (!isDate(from) || (to && !isDate(to))) throw Error('請填寫有效日期，格式 YYYY-MM-DD')
  if (to && to <= from) throw Error('失效日必須晚於生效日；失效日當日起不適用')
}
export function settingStatus(setting: Setting, date: string): string {
  if (!isDate(date)) return '展示日期無效'
  if (!setting.active) return '已停用'
  if (date < setting.from) return '尚未生效'
  if (setting.to && date >= setting.to) return '已失效'
  return '有效'
}
export function requireSetting(state: HrState, id: string, date: string, kind?: string): Setting {
  const setting = state.settings.find((x) => x.id === id && (!kind || x.kind === kind))
  if (!setting) throw Error(`請先建立有效的${kind || '共用設定'}`)
  const status = settingStatus(setting, date)
  if (status !== '有效')
    throw Error(`${setting.name} v${setting.version}：${status}（查詢日 ${date}）`)
  return setting
}
export function resolveEmployee(state: HrState, id: string, date: string): Employee | undefined {
  if (!isDate(date)) return undefined
  // Append order resolves a same-effective-date correction without mutating previous records.
  const candidates = state.employeeVersions.filter(
    (v) => v.employeeId === id && v.profile.from <= date
  )
  const version = candidates.reduce<(typeof candidates)[number] | undefined>(
    (chosen, v) => (!chosen || v.profile.from >= chosen.profile.from ? v : chosen),
    undefined
  )
  if (!version || (version.profile.to && date >= version.profile.to)) return undefined
  if (state.schemaVersion < 3) return version.profile
  const g = resolveGroup(state, id, date)
  return {
    ...version.profile,
    workMode: g?.workMode || 'fixed',
    shift: g?.shift || '',
    location: g?.locations[0] || '',
    // Legacy projection kept stable for migrated records; current clock flows use clockPoints directly.
    method: g?.methods[0] || '',
    eligible: g?.workMode === 'scheduled' ? [...g.eligible] : []
  }
}
export function assignmentStatus(
  state: HrState,
  employee: Employee | undefined,
  date: string
): string {
  if (!employee) return '此日無適用人員版本'
  if (state.schemaVersion >= 3)
    return groupStatus(state, resolveGroup(state, employee.id, date), date)
  for (const id of [
    employee.shift,
    employee.location,
    employee.method,
    employee.leave,
    employee.pay,
    ...employee.eligible
  ]) {
    const item = state.settings.find((x) => x.id === id)
    if (!item) return '引用設定不存在'
    if (settingStatus(item, date) !== '有效') return `${item.name}：${settingStatus(item, date)}`
  }
  return '有效'
}
