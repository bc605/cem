import type { CompanyCalendar, HrState, Setting, ShiftTime } from '@/types/hr'
import { hrRepository, type SettingInput } from './repository'
import { validatePeriod, isDate } from './effective-period'
import { cloneRecord } from './clone'
export const companyTimezone = 'Asia/Taipei' as const
export function minute(time: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw Error('時間欄位需填 HH:mm（分鐘精度）；未保存，請修正')
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
}
function offset(value: number, allowed: number[]) {
  if (!allowed.includes(value)) throw Error('日偏移不合法；未保存，請選擇提供的日偏移')
}
export function calculateShift(time: ShiftTime): number {
  offset(time.endOffset, [0, 1])
  offset(time.clockFromOffset, [-1, 0, 1])
  offset(time.clockToOffset, [0, 1])
  const start = minute(time.start),
    end = minute(time.end) + time.endOffset * 1440
  if (end <= start) throw Error('下班結束瞬間必須晚於上班；未保存，請修正時間或翌日標記')
  if (minute(time.clockFrom) + time.clockFromOffset * 1440 > start)
    throw Error('最早上班卡必須不晚於上班；未保存，請修正打卡窗口')
  if (minute(time.clockTo) + time.clockToOffset * 1440 < end)
    throw Error('最晚下班卡必須不早於下班；未保存，請修正打卡窗口')
  if (!['intervals', 'deduct'].includes(time.restMode))
    throw Error('休息模式必填；未保存，請選擇一種模式')
  if (!Number.isInteger(time.deductMinutes) || time.deductMinutes < 0)
    throw Error('扣除分鐘須為非負整數；未保存，請修正休息')
  if (
    (time.restMode === 'intervals' && time.deductMinutes !== 0) ||
    (time.restMode === 'deduct' && time.breaks.length)
  )
    throw Error('休息區間與固定扣除分鐘互斥；未保存，請清除另一模式的資料')
  let rest = time.deductMinutes
  if (time.restMode === 'intervals') {
    const periods = time.breaks
      .map((b, i) => {
        offset(b.startOffset, [0, 1])
        offset(b.endOffset, [0, 1])
        const from = minute(b.start) + b.startOffset * 1440,
          to = minute(b.end) + b.endOffset * 1440
        if (from < start || to > end || to <= from)
          throw Error(`休息第 ${i + 1} 段超出值班或起訖不合法；未保存，請修正該段`)
        return { from, to }
      })
      .sort((a, b) => a.from - b.from)
    if (periods.some((p, i) => i > 0 && p.from < periods[i - 1].to))
      throw Error('休息區間重疊；未保存，請調整休息時段')
    rest = periods.reduce((sum, p) => sum + p.to - p.from, 0)
  }
  if (rest > end - start) throw Error('休息扣除超過值班長度；未保存，請縮短休息')
  for (const days of [time.workdays, time.restdays])
    if (
      days.some((d) => !Number.isInteger(d) || d < 0 || d > 6) ||
      new Set(days).size !== days.length
    )
      throw Error('星期設定無效或重複；未保存，請重新選擇')
  if (time.workdays.some((d) => time.restdays.includes(d)))
    throw Error('星期不可同時為工作與休息；未保存，請調整星期')
  return end - start - (time.breaksCounted ? 0 : rest)
}

export function resolveShiftTime(setting: Pick<Setting, 'detail' | 'time'>): {
  time?: ShiftTime
  source: '結構化版本' | '舊摘要補讀' | '歷史資料未記錄'
  restLabel: string
} {
  if (setting.time)
    return {
      time: cloneRecord(setting.time),
      source: '結構化版本',
      restLabel:
        setting.time.restMode === 'deduct'
          ? `休息扣除 ${setting.time.deductMinutes} 分鐘`
          : setting.time.breaks.length
            ? `休息 ${setting.time.breaks.map((item) => `${item.start}–${item.end}`).join('、')}`
            : '未設定休息區間'
    }
  const match = setting.detail.match(/(\d{2}:\d{2})\s*[–—-]\s*(\d{2}:\d{2})/)
  if (!match) return { source: '歷史資料未記錄', restLabel: '歷史資料未記錄休息' }
  const start = match[1]
  const end = match[2]
  const restHours = Number(setting.detail.match(/休息\s*(\d+(?:\.\d+)?)\s*小時/)?.[1] || 0)
  const restMinutes = Number(setting.detail.match(/休息\s*(\d+)\s*分鐘/)?.[1] || 0)
  const deductMinutes = Math.round(restHours * 60) || restMinutes
  const endOffset: 0 | 1 = end <= start || setting.detail.includes('跨日') ? 1 : 0
  const time: ShiftTime = {
    start,
    end,
    endOffset,
    clockFrom: start,
    clockFromOffset: 0,
    clockTo: end,
    clockToOffset: endOffset,
    restMode: 'deduct',
    breaks: [],
    deductMinutes,
    breaksCounted: false,
    normalMinutes: 0,
    workdays: [1, 2, 3, 4, 5],
    restdays: [0, 6],
    observeHolidays: true
  }
  time.normalMinutes = calculateShift(time)
  return {
    time,
    source: '舊摘要補讀',
    restLabel: deductMinutes ? `休息扣除 ${deductMinutes} 分鐘` : '歷史資料未記錄休息'
  }
}
export function validateCalendar(calendar: CompanyCalendar, from: string, to: string) {
  validatePeriod(from, to)
  if (!calendar.company.trim() || calendar.timezone !== companyTimezone)
    throw Error('公司與 Asia/Taipei 時區必填；未保存，請補齊')
  const seen = new Set<string>()
  for (const item of calendar.exceptions) {
    if (!isDate(item.date) || item.date < from || (to && item.date >= to))
      throw Error(`行事曆例外 ${item.date || '未填日期'} 不在版本期間；未保存，請修正日期`)
    if (seen.has(item.date)) throw Error(`行事曆 ${item.date} 同日例外重複；未保存，請合併為一筆`)
    if (!['holiday', 'work'].includes(item.type) || !item.description.trim())
      throw Error('例外類型與說明必填；未保存，請補齊')
    seen.add(item.date)
  }
}
export function createTimeSetting(state: HrState, input: SettingInput, time: ShiftTime) {
  const normalized = { ...cloneRecord(time), normalMinutes: calculateShift(time) }
  hrRepository.createSetting(state, { ...input, kind: '班別範本' })
  state.settings.at(-1)!.time = normalized
}
export function createCalendarSetting(
  state: HrState,
  input: SettingInput,
  calendar: CompanyCalendar
) {
  validateCalendar(calendar, input.from, input.to || '')
  hrRepository.createSetting(state, { ...input, kind: '公司行事曆' })
  state.settings.at(-1)!.calendar = cloneRecord(calendar)
}
/** Date-only arithmetic and explicit Taipei UTC+08 offsets; never browser timezone. */
export function taipeiInstant(date: string, time: string, dayOffset: number): string {
  if (!isDate(date)) throw Error('工作日期無效')
  const [year, month, day] = date.split('-').map(Number)
  const minutes = minute(time)
  return new Date(
    Date.UTC(year, month - 1, day + dayOffset, 0, minutes) - 8 * 60 * 60 * 1000
  ).toISOString()
}
export function nextDate(date: string, days = 1): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)
}

export function formatTaipeiInstant(value: string | null, workDate: string): string {
  if (!value) return '不應出勤／不適用'
  const local = new Date(Date.parse(value) + 8 * 3600000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ')
  return local + (local.slice(0, 10) > workDate ? '（翌日）' : '')
}
