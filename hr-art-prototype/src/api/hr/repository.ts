import { groupStatus, resolveGroup } from './groups'
import { cloneRecord } from './clone'
export { cloneRecord } from './clone'
import { validateAssignment, type Employee, type State, type Setting } from './domain'
import { isDate, requireSetting, resolveEmployee, validatePeriod } from './effective-period'
import { isWorkdayLocked } from './workdays'

export type SettingInput = Pick<Setting, 'kind' | 'name' | 'detail' | 'from'> &
  Partial<Pick<Setting, 'familyId' | 'to'>>
export type ScheduleInput = { employee: string; date: string; shift: string }
/** Local adapter. UI calls commands via Pinia; replace this adapter with Python API calls. */
export const hrRepository = {
  saveEmployee(state: State, employee: Employee): void {
    if (state.schemaVersion >= 3)
      throw Error('不可新增零散綁定；未保存，請使用群組指派與獨立薪資操作')
    validateAssignment(state, employee)
    const old = state.employees.find((e) => e.id === employee.id)
    const previous = resolveEmployee(state, employee.id, employee.from) || old
    const after = cloneRecord(employee)
    state.employeeVersions.push({
      id: crypto.randomUUID(),
      employeeId: employee.id,
      recordedAt: new Date().toISOString(),
      profile: cloneRecord(after)
    })
    if (old) {
      state.assignments.push({
        at: new Date().toISOString(),
        employee: old.id,
        before: cloneRecord(previous!),
        after
      })
      Object.assign(old, after)
    } else {
      state.employees.push(after)
    }
  },
  createSetting(state: State, input: SettingInput): void {
    validatePeriod(input.from, input.to || '')
    if (!input.name.trim() || !input.detail.trim() || !input.from)
      throw Error('請填寫名稱、規則摘要與生效日期')
    if (state.settings.some((x) => x.kind === input.kind && x.name === input.name.trim()))
      throw Error('同類設定名稱不可重複')
    const id = crypto.randomUUID()
    const familyId = input.familyId || id
    if (
      input.familyId &&
      !state.settings.some((x) => x.familyId === input.familyId && x.kind === input.kind)
    )
      throw Error('設定版本系列不存在')
    const version =
      Math.max(0, ...state.settings.filter((x) => x.familyId === familyId).map((x) => x.version)) +
      1
    state.settings.push({
      ...input,
      id,
      familyId,
      version,
      to: input.to || '',
      name: input.name.trim(),
      active: true
    })
  },
  disableSetting(state: State, id: string): void {
    if (
      state.groups.some((g) =>
        [
          g.shift,
          g.calendarId,
          ...g.locations,
          ...(state.schemaVersion < 7 ? g.methods : []),
          ...g.rules,
          ...g.eligible
        ].includes(id)
      )
    )
      throw Error('此原子版本仍被群組草稿或已發布版本引用；未停用，請保留歷史並建立新原子版本')
    if (
      state.employeeVersions.some(({ profile: e }) =>
        [e.shift, e.location, e.method, e.leave, e.pay, ...e.eligible].includes(id)
      )
    )
      throw Error('此設定仍有人員或歷史版本引用，請保留原版本並建立新版本')
    const setting = state.settings.find((x) => x.id === id)
    if (!setting) throw Error('設定不存在')
    if (state.schedule.some((x) => x.shift === id && x.status === '已發布'))
      throw Error('已發布班表引用此設定，請保留此版本')
    setting.active = false
  },
  addShift(state: State, input: ScheduleInput): void {
    const group = resolveGroup(state, input.employee, input.date)
    if (state.schemaVersion >= 3 && groupStatus(state, group, input.date) !== '有效')
      throw Error('此日群組無效；未保存，請檢查群組指派與原子版本')
    const e = resolveEmployee(state, input.employee, input.date)
    const workMode = state.schemaVersion >= 3 ? group?.workMode : e?.workMode
    const eligible = state.schemaVersion >= 3 ? group?.eligible || [] : e?.eligible || []
    if (workMode === 'fixed') throw Error('此日選班資格不適用：值班設定為固定班，不可建立逐日班表')
    if (!e || e.status !== '在職' || e.from > input.date || !eligible.includes(input.shift))
      throw Error('人員尚未具備此日期的個人選班資格')
    if (!isDate(input.date)) throw Error('請選擇有效工作日期')
    if (isWorkdayLocked(state, input.date)) throw Error('此工作日期已月結，不能新增或修改班表')
    if (state.schedule.some((x) => x.employee === e.id && x.date === input.date))
      throw Error('同一人同一天已排班，請勿重複安排')
    const setting = requireSetting(state, input.shift, input.date, '班別範本')
    state.schedule.push({ ...input, name: setting.name, status: '草稿' })
  },
  removeShift(state: State, index: number): void {
    if (state.schedule[index]?.status !== '草稿') throw Error('只能移除草稿，正式班表須保留')
    state.schedule.splice(index, 1)
  }
}
