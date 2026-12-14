import { z } from 'zod'

const sources: Record<string,string> = {
  "A": "員工主檔工號；元大檔採確認快照的顯示工號。",
  "B": "薪期末的人事姓名。",
  "C": "員工主檔的暱稱，以薪期月底資料帶入。",
  "E": "依薪期末人事異動追溯部門。",
  "F": "員工主檔實際到職日。",
  "G": "員工主檔身分證字號。",
  "H": "員工主檔生日。",
  "I": "由到職、在職及離職異動求計薪日數；整月以 30 日計。",
  "J": "在職計薪日與生效薪資版本的投保起迄日交集；整月 30 日，起迄未填時依在職期間。",
  "K": "生效的試用／正式薪資。異動月以分段日薪加總後折算表列月薪。",
  "L": "生效的本薪與伙食、交通依日分段加總；單一整月或改 K、N、I 時依 (K＋N) × I ÷ 30。",
  "M": "L＋R。",
  "N": "生效薪資版本的伙食與車資，依計薪天數換算月額。",
  "O": "L ÷ 30 ÷ 8 × AZ，四捨五入至元。",
  "P": "本期核定金額，預設 0。",
  "Q": "生效薪資版本的每月勞健保補貼按計薪天數分段，允許本期調整。",
  "R": "薪資版本全勤獎金按期計給，再依假別及已核定的調整減發。",
  "S": "AT＋AU。",
  "T": "依當日有效底薪、遲到早退分鐘計算，允許人工核定；適用辦公室月緩衝時扣除免計遲到分鐘，再乘 K ÷ 30 ÷ 8 ÷ 60。",
  "U": "M ÷ 30 ÷ 8 × AW，四捨五入至元。",
  "V": "本期核定扣款及以前薪期扣回。",
  "W": "取 AG，核定例外可覆寫 W。",
  "X": "取 AH。",
  "Y": "取 AM 的個人自提額。",
  "Z": "實發＝M＋未休、禮金、補助、加班及核定加項－BB。",
  "AA": "薪轉制取 Z，現金制取 0，混合制取固定薪轉額與實發兩者中較低者。",
  "AB": "Z－AA。",
  "AC": "員工生效薪資投保版本的勞保月投保薪資。舊費額表未設基數時顯示級距名稱。",
  "AD": "員工生效薪資投保版本的健保月投保金額。舊表未設基數時顯示級距名稱。",
  "AE": "員工生效薪資投保版本的勞退月提繳工資。",
  "AF": "月底有效的薪資投保版本之健保眷屬數。",
  "AG": "依員工生效薪資投保版本取個人月勞保，按投保日分段。",
  "AH": "月底員工生效薪資投保版本每人月健保 ×（1＋計費眷屬數）；系統計費眷屬上限 3。",
  "AI": "員工生效薪資投保版本公司月勞保費，按投保日分段。",
  "AJ": "月底員工生效薪資投保版本的公司月健保。",
  "AK": "勞保月投保薪資 × 員工投保設定的墊償費率 × 投保期間比例，加總後進位至元。",
  "AL": "依員工生效薪資投保版本取公司月提繳金額，按投保日分段。",
  "AM": "當日勞退提繳工資 × 員工自提率，按投保日分段。",
  "AN": "AG＋AH＋AI＋AJ＋AK＋AL。",
  "AO": "Z＋AN。列表右上的公司總費用加總篩選結果的 AO。",
  "AP": "L－S－T。",
  "AQ": "L－S－T－Y。",
  "AR": "O＋P＋Y＋N。",
  "AT": "已核准、非病假與生理假的不給薪部分，按請假日薪資版本及班別工時計價。",
  "AU": "已核准病假、生理假依假別群組給薪比例計算不給薪部分。",
  "AV": "值班、打卡、核准請假與彈性工時算出的遲到及早退分鐘合計。",
  "AW": "人事依補卡、缺卡結果核定本期時數，預設 0。",
  "AX": "本期人工核定；下班卡晚於班表只提醒核對。",
  "AY": "本期人工核定倍率。系統按 K ÷ 30 ÷ 8 × AX × AY 計價，預設倍率 1。",
  "AZ": "本期核定折現的時數，供 O 計價。",
  "BA": "薪期結束前的人事離職異動記錄。",
  "BB": "S＋T＋U＋V＋W＋X＋Y。"
}

export const sections = [
  ['員工資料', 'A 工號|B 姓名|C 英文名|E 部門|F 入職日|G 身分證字號|H 出生日期'],
  ['計薪基礎', 'I 上班天數|J 投保天數|K 底薪|L 應領底薪（含伙食）|M 全薪（含伙食與全勤）'],
  ['加項', 'N 伙食＋交通|O 特休未休|P 生日禮金|Q 勞健保補助|R 全勤獎金'],
  ['減項', 'S 請假|T 遲到／早退|U 缺卡扣薪|V 其他減項|W 勞保個人負擔|X 健保個人負擔|Y 勞退自提'],
  ['薪資總額', 'Z 應領薪資|AA 轉帳|AB 現金'],
  ['勞健保級距', 'AC 勞保級距|AD 健保級距|AE 勞退級距|AF 眷屬加保'],
  [
    '公司負擔款項',
    'AG 勞保個人負擔|AH 健保個人負擔|AI 勞保公司負擔|AJ 健保公司負擔|AK 墊償|AL 勞退提繳|AM 勞退自提|AN 公司待付款|AO 公司總費用合計'
  ],
  ['所得彙總', 'AP 薪資總額|AQ 應稅|AR 免稅'],
  [
    '出勤與結清',
    'AT 請假扣薪（全薪）|AU 請假扣薪（半薪）|AV 遲到早退分鐘|AW 缺卡計扣時數|AX 加班時數|AY 加班加權|AZ 特休未休時數|BA 離職日期|BB 扣項小計'
  ]
].map(([name, list]) => ({
  name: name!,
  columns: list!.split('|').map((entry) => {
    const [key, label] = entry.split(' ') as [string, string]
    const kind = ['F', 'H', 'BA'].includes(key)
      ? 'date'
      : ['A', 'B', 'C', 'D', 'E', 'G', 'AC', 'AD'].includes(key)
        ? 'text'
        : 'number'
    return { key, label, kind, source:sources[key]! }
  })
}))
type Cells = Record<string, string | number>
const definitions = sections.flatMap((s) => s.columns)
export const overrides = z
  .record(z.string(), z.union([z.string().max(120), z.number().finite()]))
  .superRefine((values, ctx) => {
    for (const [k, v] of Object.entries(values)) {
      // Earlier saved adjustments may still carry the retired worksheet column.
      if (k === 'D' && typeof v === 'string') continue
      const col = definitions.find((c) => c.key === k)
      const decimal = ['AX', 'AY', 'AZ', 'AW', 'I', 'J'].includes(k)
      let ok =
        col?.kind === 'number'
          ? typeof v === 'number' && (v >= 0 || ['AP','AQ','AR'].includes(k)) && Math.abs(v) <= 1e9 && (decimal || Number.isInteger(v))
          : typeof v === 'string'
      if (col?.kind === 'date' && v !== '') ok = z.iso.date().safeParse(v).success
      if (['A', 'B'].includes(k)) ok = typeof v === 'string' && !!v.trim()
      if (['I', 'J'].includes(k)) ok = ok && Number(v) <= 31
      if (!col || !ok) ctx.addIssue({ code: 'custom', path: [k], message: '欄位值不正確' })
    }
  })
type Source = {
  id: string
  name: string
  department: string
  company: string
  days: number
  fixedTransfer: number | null
  mode: string
  gross: number
  deducted: number
  net: number
  cash: number
  transfer: number
  employer: number
  items: Record<string, number>
  leaveItems: { category: string; minutes: number; amount: number }[]
}
export function makeSheet(source: Source, defaults: Cells, changes: Cells) {
  const cells: Cells = {}
  const value = (k: string, v: string | number) => (cells[k] = changes[k] ?? defaults[k] ?? v)
  const num = (k: string, v: number) => Number(value(k, Math.round(v)))
  const p = source.items
  const totalLeave = source.leaveItems.reduce((s, l) => s + l.amount, 0)
  const sick = source.leaveItems
    .filter((l) => ['sick', 'menstrual'].includes(l.category))
    .reduce((s, l) => s + l.amount, 0)
  for (const [k, v] of Object.entries({
    A: source.id,
    B: source.name,
    C: '',
    D: '',
    E: source.department,
    F: '',
    G: '',
    H: '',
    BA: ''
  }))
    value(k, v)
  const days = num('I', source.days),
    insuredDays = num('J', source.days)
  const base = num('K', p.base!),
    allowance = num('N', p.meal! + p.travel!),
    bonus = num('R', p.bonus!)
  const fraction = days / 30
  const earned = num(
    'L',
    changes.K !== undefined || changes.N !== undefined || changes.I !== undefined
      ? (base + allowance) * fraction
      : p.base! + p.meal! + p.travel!
  )
  const full = num('M', earned + bonus)
  const hours = Number(value('AZ', 0)),
    overtime = Number(value('AX', 0)),
    multiplier = Number(value('AY', 1))
  const unused = num('O', (earned / 30 / 8) * hours),
    birthday = num('P', 0),
    subsidy = num('Q', 0)
  const overtimePay = Math.round((base / 30 / 8) * overtime * multiplier)
  const rebased=changes.K!==undefined||changes.N!==undefined
  const whole = num('AT', rebased?(base+allowance)/30*Number(defaults.wholeUnpaidDays):totalLeave - sick),
    half = num('AU', rebased?(base+allowance)/30*Number(defaults.halfUnpaidDays):sick)
  const leave = num('S', whole + half)
  const minutes = num('AV', 0)
  const late = num(
    'T',
    changes.AV !== undefined || changes.K !== undefined
      ? (base / 30 / 8 / 60) * Math.max(0, minutes - Number(defaults.graceUsed ?? 0))
      : p.timeDeduction!
  )
  const missingHours = Number(value('AW', 0)),
    missed = num('U', (full / 30 / 8) * missingHours),
    other = num('V', p.otherDeduction!)
  value('AC', '')
  value('AD', '')
  const pensionBase = num('AE', 0),
    dependents = num('AF', 0)
  const originalInsuranceDays = Number(defaults.J ?? source.days)
  const ratio = originalInsuranceDays ? insuredDays / originalInsuranceDays : 0
  const labor = num('AG', Number(defaults.adjustedLabor ?? p.labor!) * ratio),
    health = num(
      'AH',
      Number(defaults.adjustedHealth ?? p.health! / (1 + Math.min(3, Number(defaults.AF ?? 0)))) *
        (1 + Math.min(3, dependents))
    )
  const self = num(
    'AM',
    p.pension! * ratio * (Number(defaults.AE) > 0 ? pensionBase / Number(defaults.AE) : 1)
  )
  const w = num('W', labor),
    x = num('X', health),
    y = num('Y', self)
  const erLabor = num('AI', Number(defaults.companyLabor ?? source.employer) * ratio)
  const erHealth = num('AJ', Number(defaults.companyHealth ?? 0)),
    advance = num('AK', Math.ceil(Number(defaults.advanceRaw ?? 0)*ratio-1e-9))
  const erPension = num(
    'AL',
    Number(defaults.companyPension ?? 0) *
      ratio *
      (Number(defaults.AE) > 0 ? pensionBase / Number(defaults.AE) : 1)
  )
  const payable = num('AN', labor + health + erLabor + erHealth + advance + erPension)
  const deductions = num('BB', leave + late + missed + other + w + x + y)
  const gross = full + unused + birthday + subsidy + overtimePay + p.addition!
  const net = num('Z', gross - deductions)
  const defaultTransfer =
    source.mode === '薪轉'
      ? net
      : source.mode === '現金'
        ? 0
        : Math.min(source.fixedTransfer ?? 0, Math.max(0, net))
  const transfer = num('AA', changes.AB !== undefined ? net - Number(changes.AB) : defaultTransfer)
  const cash = num('AB', net - transfer)
  num('AO', net + payable)
  num('AP', earned - leave - late)
  num('AQ', earned - leave - late - y)
  num('AR', unused + birthday + y + allowance)
  const paidAllowance =
    changes.I !== undefined || changes.N !== undefined || changes.K !== undefined
      ? Math.round(allowance * fraction)
      : p.meal! + p.travel!
  const slipBase = earned - paidAllowance
  const payAdjustment =
    net +
    deductions -
    (slipBase + paidAllowance + bonus + unused + birthday + subsidy + overtimePay + p.addition!)
  const deductAdjustment = deductions - (w + x + y + leave + late + missed + other)
  return {
    cells,
    gross: net + deductions,
    deducted: deductions,
    net,
    transfer,
    cash,
    employer: erLabor + erHealth + erPension + advance,
    breakdown: {
      base: slipBase,
      allowance: paidAllowance,
      bonus,
      unused,
      birthday,
      subsidy,
      overtimePay,
      addition: p.addition!,
      payAdjustment,
      labor: w,
      health: x,
      pension: y,
      leave,
      late,
      missed,
      other,
      deductAdjustment
    }
  }
}
