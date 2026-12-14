import { estimateInsurance, insuranceInputs } from './insurance-estimate.js'
import { createHash } from 'node:crypto'
import { bracket, insuranceTable, legacyInsuranceVersions, type PersonInsurance } from './employee-insurance.js'
import { z } from 'zod'
import type { SqlExecutor } from './db.js'
import { quotaEntries, days, sameQuota, sumDays } from './attendance-work.js'
import { paidDays } from './attendance-rules.js'
import { monthlyPunchOverview } from './punch-overview.js'
import { makeSheet, overrides } from './payroll-sheet.js'

export const monthSchema = z.string().regex(/^(20\d\d)-(0[1-9]|1[0-2])$/)
export function adjacentMonth(month: string, offset: number) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + offset, 1))
    .toISOString()
    .slice(0, 7)
}
export const adjustment = z.object({
  fields: overrides.default({}),
  addition: z.number().int().nonnegative().default(0),
  deduction: z.number().int().nonnegative().default(0),
  attendanceDeduction: z.number().int().nonnegative().nullable().default(null),
  bonusLoss: z.number().int().nonnegative().default(0),
  reason: z.string().trim().max(300).default(''),
  reviewedAttendance: z.string().default('')
})
export type Adjust = z.infer<typeof adjustment>
type Comp = PersonInsurance & {
  payment?: string
  bank?: string
  account?: string
  transferAmount?: number
  probationSalary?: number
  regularSalary?: number
  latePolicy?: string
  insuranceAllowance?: number
  attendanceBonus?: number
  meal?: number
  travel?: number
  insuranceStarts?: string | null
  insuranceEnds?: string | null
  insuranceGroup?: string
  bracket?: string
  dependents?: number
  pensionRate?: number
}
type Employee = {
  employeeNo:string
  nickname: string
  id: string
  name: string
  title: string
  department: string
  company: string
  hire: string
  confirmation: string | null
  stage: string
  status: string
  birthday: string | null
  nationalId: string
  companyId: number
  departmentId: number
  teamId: number | null
}
type Change = { date: string; before: Record<string, string>; after: Record<string, string> }
export const fingerprint = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex')
export async function calculate(tx: SqlExecutor, month: string, id: string, adj: Adjust) {
  const first = month + '-01',
    next = adjacentMonth(month, 1) + '-01'
  const length = new Date(Date.parse(next) - 86400000).getUTCDate()
  const last = month + '-' + length
  const [e] = await tx.query<Employee>(
    `SELECT e.id,e.employee_no AS "employeeNo",e.name,e.nickname,e.title,e.status,e.national_id AS "nationalId",e.birthday::text AS birthday,d.name AS department,c.name AS company,
    e.company_id AS "companyId",e.department_id AS "departmentId",e.team_id AS "teamId",
    e.hire_date::text AS hire,e.probation_end_date::text AS confirmation,e.employment_stage AS stage
    FROM employees e JOIN departments d ON d.id=e.department_id JOIN companies c ON c.id=e.company_id LEFT JOIN teams t ON t.id=e.team_id WHERE e.id=$1`,
    [id]
  )
  if (!e) throw Error('員工不存在')
  const changes = await tx.query<Change>(
    `SELECT CASE WHEN action='auto-confirm' THEN coalesce(effective_date,$2::date,(occurred_at AT TIME ZONE 'Asia/Taipei')::date)
    ELSE coalesce(effective_date,(occurred_at AT TIME ZONE 'Asia/Taipei')::date) END::text AS date,before_summary AS before,after_summary AS after
    FROM audit_events WHERE entity_type='employee' AND entity_id=$1 ORDER BY date,id`,
    [id, e.confirmation]
  )
  function at(key: string, date: string, fallback: string) {
    const events = changes.filter(
      (v) => Object.hasOwn(v.after, key) && v.before[key] !== v.after[key]
    )
    const prior = events.filter((v) => v.date <= date).at(-1)
    if (prior) return String(prior.after[key] ?? '')
    const later = events.find((v) => v.date > date && Object.hasOwn(v.before, key))
    return later ? String(later.before[key] ?? '') : fallback
  }
  const versions = await tx.query<{ starts: string; details: Comp }>(
    'SELECT starts::text,details FROM salary_versions WHERE employee_id=$1 AND starts<=$2 ORDER BY starts',
    [id, last]
  )
  const groups = versions.some(v => v.details.insuranceMode !== 'employee' && v.details.bracket)
    ? await legacyInsuranceVersions(tx,last) : []
  const pending = await tx.query(
    'SELECT id FROM pending_employment_changes WHERE employee_id=$1 AND effective_date<=$2',
    [id, last]
  )
  const assignments = await tx.query<{ starts: string; ends: string }>(
    `SELECT greatest(a.starts,d.starts)::text AS starts,least(a.ends,d.ends,$3::date)::text AS ends
    FROM attendance_assignments a JOIN attendance_settings d ON d.id=a.duty_id WHERE a.employee_id=$1 AND d.status IN ('published','retired')
    AND a.starts<=$3 AND coalesce(a.ends,'infinity')>=$2`,
    [id, first, last]
  )
  const issues = new Set<string>(),
    dayData = new Map<
      string,
      { base: number; meal: number; travel: number; bonus: number; comp: Comp }
    >()
  const orgDate = last
  const [org] = await tx.query<{ company: string; department: string; team: string | null; valid: boolean }>(
    `SELECT c.name AS company,d.name AS department,(SELECT name FROM teams WHERE id=$3) AS team,
    d.company_id=c.id AND ($3::int IS NULL OR EXISTS(SELECT 1 FROM teams t WHERE t.id=$3 AND t.department_id=d.id)) AS valid
    FROM companies c,departments d WHERE c.id=$1 AND d.id=$2`,
    [
      at('companyId', orgDate, String(e.companyId)),
      at('departmentId', orgDate, String(e.departmentId)),
      at('teamId', orgDate, String(e.teamId ?? '')) || null
    ]
  )
  if (!org?.valid) issues.add('公司、部門或組別的歸屬不一致')
  if (pending.length) issues.add('薪期內有尚未套用的人事異動')
  if (e.confirmation && e.confirmation < e.hire) issues.add('試用期滿日早於到職日')
  let labor = 0,
    health = 0,
    pension = 0,
    employer = 0,
    advance = 0,
    companyLabor = 0,
    companyPension = 0
  let insuranceAtEnd: z.infer<typeof bracket> | undefined,
    dependents = 0
  let latest: Comp = {}
  const intervals: {
    from: string
    to: string
    stage: string
    salary: number
    version: string
    insurance: string
  }[] = []
  const activeDates = Array.from(
    { length },
    (_, i) => month + '-' + String(i + 1).padStart(2, '0')
  ).filter((date) => date >= e.hire && at('status', date, e.status) === 'active')
  const weight =
    activeDates.length === length
      ? 1 / length
      : Math.min(1 / 30, 1 / Math.max(1, activeDates.length))
  const insuredDates = new Set(activeDates.filter(date=>{
    const c=versions.filter(v=>v.starts<=date).at(-1)?.details
    return (!c?.insuranceStarts || c.insuranceStarts<=date) && (!c?.insuranceEnds || c.insuranceEnds>=date)
  }))
  const insuranceWeight = 1/(insuredDates.size===length ? length : Math.max(30,insuredDates.size))
  const ratePeriods = new Map<string,{details:Comp; days:number}>()
  let rateDays = 0, rateCalendarDays = 0
  for (const date of activeDates) {
    const v = versions.filter((v) => v.starts <= date).at(-1)
    const c = v?.details ?? {}
    latest = c
    const stage = at('employmentStage', date, e.stage)
    if (stage === 'probation' && e.confirmation && date >= e.confirmation)
      issues.add('試用期滿後仍未完成轉正異動')
    const base = stage === 'regular' ? c.regularSalary : c.probationSalary
    if (base == null || base <= 0)
      issues.add('缺少適用生效日的' + (stage === 'regular' ? '正式' : '試用') + '薪資')
    if (!assignments.some((a) => a.starts <= date && a.ends >= date))
      issues.add('在職期間缺少有效值班指派')
    dayData.set(date, {
      base: base ?? 0,
      meal: c.meal ?? 0,
      travel: c.travel ?? 0,
      bonus: c.attendanceBonus ?? 0,
      comp: c
    })
    const group = insuranceTable(groups,c,date)
    const b = c.insuranceMode === 'employee' ? group?.brackets[0] : group?.brackets.find((b) => b.level === c.bracket)
    const insured = insuredDates.has(date)
    if (insured && !b) issues.add('請補齊員工主檔生效中的投保級距與個人、公司負擔金額')
    if (insured && b) {
      let dayWeight = insuranceWeight
      if (c.premiumModel === 'rates') {
        const dayNumber = Number(date.slice(-2))
        let days = 1
        if (dayNumber === 31 && insuredDates.has(month+'-30')) days = 0
        if (date === last && length < 30) days += 30-length
        rateDays += days
        rateCalendarDays++
        dayWeight = days / 30
        const key = JSON.stringify(insuranceInputs.parse(c))
        const period = ratePeriods.get(key) ?? {details:c, days:0}
        period.days += days
        ratePeriods.set(key,period)
      } else {
        labor += b.labor * dayWeight
        companyLabor += b.employerLabor * dayWeight
        companyPension += b.employerPension * dayWeight
        employer += (b.employerLabor + b.employerPension) * dayWeight
      }
      advance += (b.laborBase ?? 0) * (b.advanceRate ?? 0.025) / 100 * dayWeight
      pension += ((b.pensionBase * (c.pensionRate ?? 0)) / 100) * dayWeight
    }
    if (insured && date === last) {
      insuranceAtEnd = b
      dependents = c.dependents ?? 0
    }
    const prev = intervals.at(-1)
    const insurance = !insured ? '不在投保期間' : c.insuranceMode === 'employee' && b ? '員工主檔 / '+v?.starts+' / '+b.level : group ? group.name + ' / ' + group.starts + ' / ' + c.bracket : '未設定'
    if (
      prev &&
      prev.stage === stage &&
      prev.version === (v?.starts ?? '') &&
      prev.insurance === insurance &&
      Date.parse(prev.to) + 86400000 === Date.parse(date)
    )
      prev.to = date
    else
      intervals.push({
        from: date,
        to: date,
        stage,
        salary: base ?? 0,
        version: v?.starts ?? '',
        insurance
      })
  }
  for (const period of ratePeriods.values()) {
    const fees = estimateInsurance(period.details,first,period.days)
    labor += fees.laborInsurance
    companyLabor += fees.employerLabor
    companyPension += fees.employerPension
    employer += fees.employerLabor + fees.employerPension
  }
  if (!activeDates.length) latest = versions.at(-1)?.details ?? {}
  if (!activeDates.length) issues.add('本期沒有可計薪的在職日')
  if (insuranceAtEnd) {
    health = insuranceAtEnd.health * (1 + Math.min(3, dependents))
    employer += insuranceAtEnd.employerHealth
  }
  const total = (key: 'base' | 'meal' | 'travel' | 'bonus') =>
    Math.round(Array.from(dayData.values()).reduce((s, d) => s + d[key] * weight, 0))
  const base = total('base'),
    meal = total('meal'),
    travel = total('travel'),
    bonus = total('bonus')
  const leaves = (await quotaEntries(tx, id, last)).filter((l) => l.date <= last)
  const approved = leaves
    .filter((l) => l.status === 'approved')
    .sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.id - b.id)
  if (leaves.some((l) => l.status === 'pending' && l.date >= first)) issues.add('薪期內有待審假單')
  const leaveItems: {
    date: string
    name: string
    category: string
    minutes: number
    amount: number
  }[] = []
  let wholeUnpaidDays=0,halfUnpaidDays=0
  let autoBonusLoss = 0,
    sickMinutes = 0
  for (const [index, l] of approved.entries()) {
    if (l.date < first) continue
    const d = dayData.get(l.date)
    if (!d) {
      issues.add('已核准假單與任職期間不一致')
      continue
    }
    const units = days(l)
    const used = sumDays(
      approved.slice(0, index).filter((p) => sameQuota(p, l.id, l.rule, l.leaveCode, l.date))
    )
    const unpaid = units - paidDays(l.rule, used, units)
    if(['sick','menstrual'].includes(l.rule.category))halfUnpaidDays+=unpaid
    else wholeUnpaidDays+=unpaid
    leaveItems.push({
      date: l.date,
      name: l.leaveName,
      category: l.rule.category,
      minutes: l.minutes,
      amount: Math.round(((d.base + d.meal + d.travel) / 30) * unpaid)
    })
    if (l.rule.bonus === 'proportional') {
      const threshold = (l.rule.bonusGraceDays ?? 0) * 480
      const prior = l.rule.category === 'sick' ? sickMinutes : 0
      const charge = Math.max(0, prior + l.minutes - threshold) - Math.max(0, prior - threshold)
      autoBonusLoss += (d.bonus * charge) / (30 * 480)
      if (l.rule.category === 'sick') sickMinutes += l.minutes
    }
  }
  const overview = (await monthlyPunchOverview(tx, month, id)).get(id)
  const exceptions = Object.entries(overview?.punchDays ?? {})
    .filter(([, v]) => v.length)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => k + ' ' + v.join('、'))
  for (const l of approved.filter((l) => l.date >= first && l.rule.bonus === 'manual'))
    exceptions.push(l.date + ' ' + l.leaveName + ' 全勤須人工核對')
  let timeDeduction = 0, graceUsed = 0, excessOfficeLate = false
  for (const [date, info] of Object.entries(overview?.payrollDays ?? {}).sort(([a],[b])=>a.localeCompare(b))) {
    if (info.review) exceptions.push(date + ' ' + info.review)
    const day = dayData.get(date)
    let billable = info.minutes
    if (day?.comp.latePolicy === 'marketingOffice') {
      const late = info.late ?? 0
      const exempt = Math.min(30-graceUsed,late)
      graceUsed += exempt
      if(late>exempt) excessOfficeLate=true
      billable -= exempt
    }
    timeDeduction += ((day?.base ?? 0) / 30 / 8 / 60) * billable
  }
  exceptions.sort()
  const attendanceSuggested = Math.round(timeDeduction)
  const attendanceHash = fingerprint({ exceptions, attendanceSuggested })
  if (exceptions.length && (adj.reviewedAttendance !== attendanceHash || !adj.reason))
    issues.add('出勤異常或全勤條件待核對')
  if (overview?.calendarUnavailable) issues.add('年度行事曆尚未取得')
  const grantedBonus = excessOfficeLate ? 0 : Math.max(0, bonus - Math.round(autoBonusLoss) - adj.bonusLoss)
  const corrections = await tx.query<{ source: string; amount: number; reason: string }>(
    'SELECT source_month AS source,amount,reason FROM payroll_corrections WHERE target_month=$1 AND employee_id=$2 ORDER BY id',
    [month, id]
  )
  if (corrections.length && !activeDates.length) issues.delete('本期沒有可計薪的在職日')
  const plus = corrections.reduce((s, c) => s + Math.max(0, c.amount), 0)
  const minus = corrections.reduce((s, c) => s + Math.max(0, -c.amount), 0)
  const items = {
    base,
    meal,
    travel,
    bonus: grantedBonus,
    addition: adj.addition + plus,
    otherDeduction: adj.deduction + minus,
    timeDeduction: adj.attendanceDeduction ?? attendanceSuggested,
    labor: Math.round(labor),
    health: Math.round(health),
    pension: Math.round(pension)
  }
  const gross = base + meal + travel + grantedBonus + items.addition
  const deducted =
    items.labor +
    items.health +
    items.pension +
    items.timeDeduction +
    items.otherDeduction +
    leaveItems.reduce((s, l) => s + l.amount, 0)
  const net = gross - deducted
  const mode = latest.payment
  if (!mode) issues.add('尚未設定薪資發放方式')
  const split = latest.transferAmount
  const transfer =
    mode === '薪轉' ? net : mode === '現金' ? 0 : Math.min(split ?? 0, Math.max(0, net))
  if (mode === '現金+薪轉' && (!Number.isSafeInteger(split) || (split ?? 0) <= 0))
    issues.add('請於員工薪資投保設定固定薪轉金額')
  if (!Number.isSafeInteger(transfer) || transfer < 0 || transfer > net || net < 0)
    issues.add('轉帳與現金拆分金額不合理')
  const company = org?.company ?? e.company,
    department = org?.department ?? e.department,
    title = at('title', last, e.title)
  const result = {
    id,
    corrections,
    name: at('name', last, e.name),
    department,
    company,
    title,
    days: activeDates.length,
    intervals,
    items,
    leaveItems,
    exceptions,
    attendanceSuggested,
    attendanceHash,
    issues: [...issues],
    gross,
    deducted,
    net,
    transfer,
    cash: net - transfer,
    employer: Math.round(employer),
    fixedTransfer: mode === '現金+薪轉' ? (split ?? null) : null,
    mode: mode ?? '',
    reason: adj.reason
  }
  const legacyHash = fingerprint(result)
  const lateMinutes = Object.values(overview?.payrollDays ?? {}).reduce(
    (sum, d) => sum + d.minutes,
    0
  )
  const countedDays = activeDates.length === length ? 30 : activeDates.length
  const insuranceDays = insuredDates.size===length ? 30 : Math.min(insuredDates.size-rateCalendarDays+rateDays,30)
  const group = insuranceTable(groups,latest,activeDates.at(-1) ?? last)
  const tier = latest.insuranceMode==='employee' ? group?.brackets[0] : group?.brackets.find(b=>b.level===latest.bracket)
  const laborTier =
    adj.fields.AC === undefined ? undefined : group?.brackets.find((b) => b.level === adj.fields.AC || (b.laborBase !== undefined && String(b.laborBase) === adj.fields.AC))
  const healthTier =
    adj.fields.AD === undefined ? undefined : group?.brackets.find((b) => b.level === adj.fields.AD || (b.healthBase !== undefined && String(b.healthBase) === adj.fields.AD))
  if (adj.fields.AC !== undefined && !laborTier && adj.fields.AG === undefined)
    issues.add('本期勞保級距無對應費額，請核定勞保個人負擔')
  if (adj.fields.AD !== undefined && !healthTier && adj.fields.AH === undefined)
    issues.add('本期健保級距無對應費額，請核定健保個人負擔')
  const defaults = {
    wholeUnpaidDays,halfUnpaidDays,
    F: e.hire,
    H: e.birthday ?? '',
    G: e.nationalId,
    C: at('nickname', last, e.nickname ?? ''),
    D: '',
    N: countedDays ? Math.round(((meal + travel) * 30) / countedDays) : 0,
    K: countedDays ? Math.round((base * 30) / countedDays) : 0,
    I: countedDays,
    J: insuranceDays,
    Q: Math.round([...dayData.values()].reduce((sum,d)=>sum+(d.comp.insuranceAllowance??0)*weight,0)),
    graceUsed,
    AV: lateMinutes,
    AC: String(tier?.laborBase ?? latest.bracket ?? ''),
    AD: String(tier?.healthBase ?? latest.bracket ?? ''),
    advanceRaw: laborTier?.laborBase !== undefined ? laborTier.laborBase*(laborTier.advanceRate ?? 0.025)/100*insuranceDays/30 : advance,
    AE: tier?.pensionBase ?? 0,
    AF: dependents,
    BA: changes.filter((v) => v.after.status === 'departed' && v.date <= last).at(-1)?.date ?? '',
    adjustedLabor: laborTier ? Math.round((laborTier.labor * insuranceDays) / 30) : Math.round(labor),
    adjustedHealth: healthTier?.health ?? health / (1 + Math.min(3, dependents)),
    companyLabor: laborTier
      ? Math.round((laborTier.employerLabor * insuranceDays) / 30)
      : Math.round(companyLabor),
    companyPension: Math.round(companyPension),
    companyHealth: healthTier?.employerHealth ?? insuranceAtEnd?.employerHealth ?? 0
  }
  const sheet = makeSheet({...result,id:at('employeeNo',last,e.employeeNo)}, defaults, adj.fields)
  const { cells, breakdown, ...totals } = sheet
  const invalid =
    !Number.isSafeInteger(totals.net) || !Number.isSafeInteger(totals.gross) ||
    totals.net < 0 ||
    totals.cash < 0 ||
    totals.transfer < 0 ||
    totals.cash + totals.transfer !== totals.net ||
    (mode === '現金' && totals.transfer !== 0) ||
    (mode === '薪轉' && totals.cash !== 0)
  if (invalid) issues.add('轉帳與現金合計必須等於實發，並符合發放方式')
  const updated = {
    ...result,
    ...totals,
    name: String(cells.B),
    department: String(cells.E),
    issues: [...issues],
    sheet: cells,
    breakdown,
    personalHours:
      leaveItems.filter((l) => l.category === 'personal').reduce((s, l) => s + l.minutes, 0) / 60,
    sickHours:
      leaveItems
        .filter((l) => ['sick', 'menstrual'].includes(l.category))
        .reduce((s, l) => s + l.minutes, 0) / 60
  }
  return {
    result: { ...updated, team:org?.team ?? null },
    hash: fingerprint([updated, Object.entries(adj.fields).sort(([a], [b]) => a.localeCompare(b))]),
    legacyHash
  }
}
export type PayrollResult = Awaited<ReturnType<typeof calculate>>['result']
