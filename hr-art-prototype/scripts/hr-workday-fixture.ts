import { seed } from '../src/mock/hr'
import type { CompanyCalendar, HrState, ShiftTime } from '../src/types/hr'
import { createCalendarSetting, createTimeSetting } from '../src/api/hr/time-settings'
import { groupRepository } from '../src/api/hr/groups'
export const standardTime = (): ShiftTime => ({
  start: '09:00',
  end: '18:00',
  endOffset: 0,
  clockFrom: '09:00',
  clockFromOffset: 0,
  clockTo: '18:00',
  clockToOffset: 0,
  restMode: 'intervals',
  breaks: [{ start: '12:00', end: '13:00', startOffset: 0, endOffset: 0 }],
  deductMinutes: 0,
  breaksCounted: false,
  normalMinutes: 480,
  workdays: [1, 2, 3, 4, 5],
  restdays: [0, 6],
  observeHolidays: true
})
export function timeVersion(s: HrState, changes: Partial<ShiftTime> = {}) {
  createTimeSetting(
    s,
    { kind: '班別範本', name: '時間' + s.settings.length, detail: '時間示範', from: '2026-09-01' },
    { ...standardTime(), ...changes }
  )
  return s.settings.at(-1)!.id
}
export function calendarVersion(s: HrState, exceptions: CompanyCalendar['exceptions'] = []) {
  createCalendarSetting(
    s,
    {
      kind: '公司行事曆',
      name: '日曆' + s.settings.length,
      detail: '非官方示範',
      from: '2026-09-01'
    },
    { company: '和光數位有限公司', timezone: 'Asia/Taipei', exceptions }
  )
  return s.settings.at(-1)!.id
}
export function attachWorkdayGroup(
  s: HrState,
  timeId: string,
  calendarId: string,
  from = '2026-09-07',
  employeeId = 'A0007'
) {
  const id = groupRepository.createDraft(s, {
    code: 'WDG-' + s.groups.length,
    name: '工作日群組',
    familyId: '',
    from,
    to: '',
    workMode: 'fixed',
    shift: timeId,
    locations: ['L1'],
    methods: ['M1'],
    rules: [s.settings.find((x) => x.kind === '打卡規則')!.id],
    eligible: [],
    calendarId
  })
  groupRepository.publish(s, id)
  groupRepository.replaceAssignment(s, { employeeId, groupId: id, from, to: '' }, '工作日測試換版')
  return id
}
export function workdayFixture() {
  const s = seed(),
    timeId = timeVersion(s),
    calendarId = calendarVersion(s)
  const groupId = attachWorkdayGroup(s, timeId, calendarId)
  return { s, timeId, calendarId, groupId }
}
