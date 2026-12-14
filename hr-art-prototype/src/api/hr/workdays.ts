import type {
  HrState,
  WorkdayPreview,
  WorkdayPreviewRow,
  WorkdayQuery,
  WorkdayRevision,
  WorkdaySource
} from '@/types/hr'
import { cloneRecord } from './clone'
import { isDate, requireSetting, resolveEmployee } from './effective-period'
import { endOf, groupStatus, resolveGroup } from './groups'
import {
  calculateShift,
  companyTimezone,
  nextDate,
  taipeiInstant,
  validateCalendar
} from './time-settings'
export function currentWorkdays(state: HrState): WorkdayRevision[] {
  return state.expectedWorkdays.map((w) => {
    const revision = state.workdayRevisions.find(
      (r) => r.id === w.currentRevisionId && r.workdayId === w.id
    )
    if (!revision) throw Error('應出勤日 currentRevision 引用遺失；請修復資料，不隱藏紀錄')
    return revision
  })
}
export function isWorkdayLocked(state: HrState, date: string): boolean {
  return (
    (state.closed && date >= '2026-09-01' && date < '2026-10-01') ||
    state.workdayClosedPeriods.some((p) => date >= p.from && (!p.to || date < p.to))
  )
}
function sourceFor(state: HrState, employeeId: string, date: string): WorkdaySource {
  const employee = resolveEmployee(state, employeeId, date)
  if (!employee) throw Error('此日無有效人事版本；請修正任職期間')
  const group = resolveGroup(state, employeeId, date)
  if (!group) throw Error('此日無主要群組指派；請至人員管理指派')
  const status = groupStatus(state, group, date)
  if (status !== '有效')
    throw Error(`群組 ${group.code} v${group.version}：${status}；請修正來源版本`)
  const assignment = state.groupAssignments.find(
    (a) =>
      a.employeeId === employeeId &&
      a.groupId === group.id &&
      a.from <= date &&
      (!endOf(state, a) || date < endOf(state, a))
  )!
  const base: WorkdaySource = {
    employeeId,
    date,
    outcome: 'not-applicable',
    expectedStart: null,
    expectedEnd: null,
    minutes: null,
    groupId: group.id,
    timeSettingId: group.shift,
    calendarId: group.calendarId || '',
    assignmentId: assignment.id,
    timezone: companyTimezone,
    reason: '',
    fingerprint: '',
    previewOnly: false
  }
  if (employee.status !== '在職') return { ...base, reason: '非在職人員，不適用固定工作日' }
  if (group.workMode === 'scheduled') return { ...base, reason: '排班制不適用；請至排班管理' }
  const shift = requireSetting(state, group.shift, date, '班別範本')
  if (!shift.time)
    throw Error(
      `值班 ${shift.name} v${shift.version} 缺結構化時間／固定星期版本；請建立新版本並換版`
    )
  const minutes = calculateShift(shift.time)
  if (minutes !== shift.time.normalMinutes) throw Error('值班正常工時與計算不一致；請檢查時間版本')
  if (!group.calendarId)
    throw Error(`群組 ${group.code} v${group.version} 缺公司行事曆版本；請建立新群組版本`)
  const calendar = requireSetting(state, group.calendarId, date, '公司行事曆')
  if (!calendar.calendar) throw Error('公司行事曆缺結構化日期資料；請補齊版本')
  validateCalendar(calendar.calendar, calendar.from, calendar.to)
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
  const exception = calendar.calendar.exceptions.find((e) => e.date === date)
  const restDays = group.weeklyRestDays ?? shift.time.restdays
  const holidayMode = group.holidayMode ?? (shift.time.observeHolidays ? '休息' : '可排班')
  let work = !restDays.includes(weekday)
  let reason = work ? '群組固定工作日' : '群組固定休息日'
  if (exception?.type === 'work') {
    work = true
    reason = `行事曆指定工作日：${exception.description}`
  } else if (exception?.type === 'holiday') {
    if (holidayMode === '休息') {
      work = false
      reason = `行事曆放假：${exception.description}`
    } else reason += '；群組允許國定假日排班，忽略放假例外'
  }
  const result: WorkdaySource = {
    ...base,
    outcome: work ? 'work' : 'rest',
    expectedStart: work ? taipeiInstant(date, shift.time.start, 0) : null,
    expectedEnd: work ? taipeiInstant(date, shift.time.end, shift.time.endOffset) : null,
    minutes: work ? minutes : null,
    reason,
    previewOnly: shift.time.endOffset === 1
  }
  if (result.previewOnly) result.reason += '；跨日班次目前只提供預覽，不會產生月結資料'
  result.fingerprint = JSON.stringify({
    employeeId,
    date,
    status: employee.status,
    groupId: group.id,
    assignmentId: assignment.id,
    timeSettingId: shift.id,
    calendarId: calendar.id,
    time: shift.time,
    exception: exception || null,
    result: { ...result, fingerprint: '' }
  })
  return result
}
export function previewWorkdays(state: HrState, query: WorkdayQuery): WorkdayPreview {
  if (!isDate(query.from) || !isDate(query.to) || query.from > query.to)
    throw Error('起訖工作日期無效；未保存，請選擇起日不晚於迄日的期間')
  if (!query.employees.length || new Set(query.employees).size !== query.employees.length)
    throw Error('請選擇至少一位且不重複的員工；尚未保存')
  if (
    (Date.parse(query.to) - Date.parse(query.from)) / 86400000 > 365 ||
    query.employees.length > 50
  )
    throw Error('本機預覽一次最多366日與50人；未保存，請縮小範圍')
  const current = currentWorkdays(state),
    rows: WorkdayPreviewRow[] = []
  for (const employeeId of query.employees)
    for (let date = query.from; date <= query.to; date = nextDate(date)) {
      const previous = current.find((w) => w.employeeId === employeeId && w.date === date)
      try {
        const candidate = sourceFor(state, employeeId, date)
        let category: WorkdayPreviewRow['category'] = '新增',
          reason = candidate.reason
        if (candidate.outcome === 'not-applicable' || candidate.previewOnly) {
          category = '不適用'
          if (previous?.outcome === 'work') {
            category = '錯誤'
            reason += '；既有應出勤仍保留待處理，不自動取消'
          }
        } else if (previous?.fingerprint === candidate.fingerprint) category = '不變'
        else if (previous) {
          category = '待更新'
          if (candidate.outcome === 'rest') reason = '待取消應出勤：' + reason
          else reason = '來源已變更，待新增修訂：' + reason
        } else if (candidate.outcome === 'rest') category = '休息／放假'
        if (isWorkdayLocked(state, date)) {
          if (category === '新增' || category === '待更新') {
            category = '已鎖定'
            reason = '此工作日期已月結；不能新增或更新，請調整選取，正式更正流程待確認'
          } else reason += '（此日已月結）'
        }
        rows.push({ employeeId, date, category, reason, candidate, previous })
      } catch (e) {
        rows.push({
          employeeId,
          date,
          category: '錯誤',
          reason: (e as Error).message + '；本批未保存',
          previous
        })
      }
    }
  const data = { query: cloneRecord(query), rows }
  return { ...data, signature: JSON.stringify(data) }
}
export function saveWorkdays(
  state: HrState,
  preview: WorkdayPreview,
  query: WorkdayQuery,
  actor: string
) {
  const latest = previewWorkdays(state, query)
  if (preview.signature !== latest.signature)
    throw Error('預覽已過期：來源、條件或月結狀態已變更；整批未保存，請重新預覽並確認')
  if (latest.rows.some((r) => r.category === '錯誤' || r.category === '已鎖定'))
    throw Error('預覽有錯誤或已鎖定日期；整批未保存，請修正來源或調整選取後重查')
  const updates = latest.rows.filter((r) => r.category === '新增' || r.category === '待更新')
  const expected = cloneRecord(state.expectedWorkdays),
    revisions = cloneRecord(state.workdayRevisions)
  for (const row of updates) {
    const source = row.candidate!
    let workday = expected.find((w) => w.employeeId === row.employeeId && w.date === row.date)
    if (!workday) {
      workday = {
        id: `WD-${row.employeeId}-${row.date}`,
        employeeId: row.employeeId,
        date: row.date,
        currentRevisionId: ''
      }
      expected.push(workday)
    }
    const revision: WorkdayRevision = {
      ...cloneRecord(source),
      id: crypto.randomUUID(),
      workdayId: workday.id,
      revision: (row.previous?.revision || 0) + 1,
      priorRevisionId: workday.currentRevisionId,
      generatedAt: new Date().toISOString(),
      actor
    }
    revisions.push(revision)
    workday.currentRevisionId = revision.id
  }
  if (updates.length) {
    state.expectedWorkdays = expected
    state.workdayRevisions = revisions
    state.logs.unshift({
      at: new Date().toISOString(),
      action: `${actor} 確認應出勤日 ${updates.length} 筆修訂（${query.from}～${query.to}）`
    })
  }
  return updates.length
}

export function validateWorkdayStorage(state: HrState) {
  const unique = (values: string[]) =>
    values.every((x) => typeof x === 'string' && !!x) && new Set(values).size === values.length
  if (
    !unique(state.expectedWorkdays.map((w) => w.id)) ||
    !unique(state.expectedWorkdays.map((w) => `${w.employeeId}/${w.date}`)) ||
    !unique(state.workdayRevisions.map((r) => r.id))
  )
    throw Error('應出勤日或修訂識別重複；原資料未修改')
  for (const period of state.workdayClosedPeriods) {
    if (!isDate(period.from) || !isDate(period.to) || period.from >= period.to || !period.source)
      throw Error('工作日鎖定期間無效；原資料未修改')
  }
  for (const workday of state.expectedWorkdays) {
    if (!isDate(workday.date) || !state.employees.some((e) => e.id === workday.employeeId))
      throw Error('應出勤日日期或員工引用無效；原資料未修改')
    const chain = state.workdayRevisions
      .filter((r) => r.workdayId === workday.id)
      .sort((a, b) => a.revision - b.revision)
    if (!chain.length || chain.at(-1)!.id !== workday.currentRevisionId)
      throw Error('应出勤日 currentRevision 引用遺失或不是最新修訂；原資料未修改')
    chain.forEach((r, i) => {
      if (
        r.employeeId !== workday.employeeId ||
        r.date !== workday.date ||
        r.revision !== i + 1 ||
        r.priorRevisionId !== (i ? chain[i - 1].id : '')
      )
        throw Error('應出勤日修訂鏈、員工或日期不一致；原資料未修改')
    })
  }
  for (const r of state.workdayRevisions) {
    if (!state.expectedWorkdays.some((w) => w.id === r.workdayId))
      throw Error('存在孤立工作日修訂；原資料未修改')
    if (
      !['work', 'rest'].includes(r.outcome) ||
      r.previewOnly ||
      !r.fingerprint ||
      !r.reason ||
      !Number.isFinite(Date.parse(r.generatedAt)) ||
      !['hr', 'admin'].includes(r.actor) ||
      r.timezone !== 'Asia/Taipei'
    )
      throw Error('工作日修訂欄位無效；原資料未修改')
    if (
      r.outcome === 'work' &&
      (!r.expectedStart ||
        !r.expectedEnd ||
        !Number.isFinite(Date.parse(r.expectedStart)) ||
        !Number.isFinite(Date.parse(r.expectedEnd)) ||
        Date.parse(r.expectedEnd) <= Date.parse(r.expectedStart) ||
        !Number.isInteger(r.minutes) ||
        r.minutes! < 0)
    )
      throw Error('工作日時段或工時無效；原資料未修改')
    if (
      r.outcome === 'rest' &&
      (r.expectedStart !== null || r.expectedEnd !== null || r.minutes !== null)
    )
      throw Error('取消應出勤修訂仍含工時；原資料未修改')
    const group = state.groups.find((g) => g.id === r.groupId)
    if (
      !group ||
      group.shift !== r.timeSettingId ||
      group.calendarId !== r.calendarId ||
      !state.settings.some((s) => s.id === r.timeSettingId && s.time) ||
      !state.settings.some((s) => s.id === r.calendarId && s.calendar) ||
      !state.groupAssignments.some(
        (a) => a.id === r.assignmentId && a.employeeId === r.employeeId && a.groupId === r.groupId
      )
    )
      throw Error('工作日來源版本引用無效；原資料未修改')
  }
}
