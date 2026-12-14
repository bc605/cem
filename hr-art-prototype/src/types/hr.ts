export type Setting = {
  id: string
  familyId: string
  version: number
  to: string
  kind: string
  name: string
  detail: string
  from: string
  active: boolean
  time?: ShiftTime
  calendar?: CompanyCalendar
  sourceUrl?: string
  importedAt?: string
  companyIds?: string[]
}
export type Employee = {
  messenger?: string
  birthday?: string | null
  nationalId?: string
  nickname?: string
  id: string
  workMode: 'fixed' | 'scheduled'
  to: string
  name: string
  dept: string
  title: string
  status: string
  shift: string
  location: string
  method: string
  leave: string
  pay: string
  eligible: string[]
  from: string
  salary: number
  companyId: string
  departmentId: string
  teamId: string
  phone: string
  email: string
  emergencyContact: string
  emergencyContactName?: string
  emergencyContactPhone?: string
  hireDate: string
  employmentStage?: '試用' | '正式' | ''
  probationEndDate?: string
  supervisorId: string
  updatedAt: string
}
export type OrganizationType = 'company' | 'department' | 'team'
export type OrganizationUnit = {
  parentDepartmentId?: string
  id: string
  code: string
  name: string
  type: OrganizationType
  parentId: string
  status: '啟用' | '停用'
  order: number
  ownerId: string
  activeFrom: string
  inactiveFrom: string
  note: string
}
export type EmploymentEvent = {
  id: string
  employeeId: string
  type: '到職' | '轉正' | '自動轉正' | '調動' | '留停' | '復職' | '離職'
  effectiveDate: string
  reason: string
  actor: string
  companyId: string
  departmentId: string
  teamId: string
  recordedAt: string
}
export interface HrState {
  schemaVersion: 2 | 3 | 4 | 5 | 6 | 7
  organizations: OrganizationUnit[]
  employmentEvents: EmploymentEvent[]
  expectedWorkdays: ExpectedWorkday[]
  workdayRevisions: WorkdayRevision[]
  workdayClosedPeriods: { from: string; to: string; source: string }[]
  groups: AttendanceGroup[]
  groupAssignments: GroupAssignment[]
  assignmentEnds: { assignmentId: string; to: string; at: string; reason: string }[]
  accounts: EmployeePortalAccount[]
  accountAudit: AccountAudit[]
  employeeVersions: { id: string; employeeId: string; recordedAt: string; profile: Employee }[]
  settings: Setting[]
  employees: Employee[]
  assignments: { at: string; employee: string; before: Employee; after: Employee }[]
  attendance: {
    id: string
    employee: string
    date: string
    raw: string
    request: string
    status: string
    decision: string
    clockIn?: string
    clockOut?: string
    source?: '原始' | '補登' | '人工新增'
    clockPointId?: string
    validationMethod?: ClockMethod
    validationResult?: string
    exception?: string
    correctionCount?: number
    history?: string[]
  }[]
  schedule: { employee: string; date: string; shift: string; name: string; status: string }[]
  closed: boolean
  payroll: {
    id: string
    at: string
    rows: { id: string; name: string; base: number; adjustment: number; total: number }[]
    total: number
  }[]
  adjustments: Record<string, number>
  logs: { at: string; action: string }[]
  notices: { at: string; text: string; recipients: string[] }[]
  clockPoints: ClockPoint[]
  leaveTypes: LeaveTypeRule[]
  leaveRequests: LeaveRequest[]
  scheduleRequests: ScheduleRequest[]
  workLogs: WorkLog[]
  changeRecords: ChangeRecord[]
  clockEvents: ClockEvent[]
  clockCorrections: ClockCorrection[]
  leaveLedger: LeaveLedgerEntry[]
}

export type AttendanceGroup = {
  id: string
  code: string
  name: string
  familyId: string
  version: number
  from: string
  to: string
  workMode: 'fixed' | 'scheduled'
  shift: string
  locations: string[]
  methods: string[]
  rules: string[]
  eligible: string[]
  active: boolean
  status: 'draft' | 'published'
  migrated?: boolean
  calendarId?: string
  weeklyRestDays?: number[]
  twoDayWeekend?: boolean
  allowRestDaySchedule?: boolean
  minimumMonthlyRestDays?: number
  nationalHolidaySeparate?: boolean
  holidayMode?: '休息' | '可排班'
  flexible?: boolean
  flexibleMinutes?: number
  monthlyCorrectionLimit?: number
  requireWorkLog?: boolean
  note?: string
}
export type GroupAssignment = {
  id: string
  employeeId: string
  groupId: string
  from: string
  to: string
  at: string
}
export type AccountStatus = '未建立' | '待啟用' | '啟用' | '鎖定' | '停用'
export type AccountAction =
  | '建立'
  | '重新啟用'
  | '啟用'
  | '停用'
  | '解鎖'
  | '重設'
  | '模擬鎖定'
  | '模擬登入'
export type EmployeePortalAccount = {
  id: string
  employeeId: string
  identifier: string
  status: Exclude<AccountStatus, '未建立'>
  createdAt: string
  lastLogin: string
  lastReset: string
}
export type AccountAudit = {
  at: string
  actor: string
  employeeId: string
  action: AccountAction
  before: AccountStatus
  after: AccountStatus
  reason: string
  outcome: '成功' | '拒絕'
}
export type PersonInput = Pick<
  Employee,
  | 'id'
  | 'name'
  | 'dept'
  | 'title'
  | 'status'
  | 'from'
  | 'to'
  | 'companyId'
  | 'departmentId'
  | 'teamId'
  | 'phone'
  | 'email'
  | 'emergencyContact'
  | 'emergencyContactName'
  | 'emergencyContactPhone'
  | 'hireDate'
  | 'employmentStage'
  | 'probationEndDate'
  | 'supervisorId'
  | 'updatedAt'
>

export type ShiftTime = {
  start: string
  end: string
  endOffset: 0 | 1
  clockFrom: string
  clockFromOffset: -1 | 0 | 1
  clockTo: string
  clockToOffset: 0 | 1
  restMode: 'intervals' | 'deduct'
  breaks: { start: string; end: string; startOffset: 0 | 1; endOffset: 0 | 1 }[]
  deductMinutes: number
  breaksCounted: boolean
  normalMinutes: number
  workdays: number[]
  restdays: number[]
  observeHolidays: boolean
}

export type ClockMethod = 'GPS 定位' | 'Wi-Fi IP' | 'Wi-Fi 機名稱'
export type ClockPoint = {
  id: string
  name: string
  address: string
  active: boolean
  methods: ClockMethod[]
  latitude?: number
  longitude?: number
  radiusMeters?: number
  ipRanges: string[]
  ssids: string[]
}
export type LeaveTypeRule = {
  id: string
  code: string
  name: string
  source: string
  from: string
  to: string
  active: boolean
  units: ('日' | '半日' | '小時')[]
  payMode: '全薪' | '半薪' | '無薪' | '自訂'
  limitNote: string
  approvalNote: string
  payrollNote: string
}
export type LeaveRequest = {
  id: string
  employeeId: string
  leaveTypeId: string
  from: string
  to: string
  hours: number
  reason: string
  status: '待審核' | '已核准' | '已駁回' | '已撤回'
  reviewer: string
  opinion: string
  attachments?: string[]
  decidedAt?: string
}
export type ScheduleRequest = {
  id: string
  employeeId: string
  month: string
  /** rest means a requested day off. Legacy shift rows remain readable but are not rest requests. */
  requestType?: 'rest' | 'legacy-shift'
  days: { date: string; shiftId?: string; kind?: 'rest' }[]
  reason: string
  status: '待審核' | '已核准' | '已駁回'
  opinion: string
  decidedAt: string
}
export type WorkLog = {
  id: string
  employeeId: string
  date: string
  content: string
  attachment: string
  status: '草稿' | '已提交'
  supervisorId: string
  completed?: string
  issues?: string
  nextStep?: string
  attachments?: string[]
  actor?: string
  proxyReason?: string
  submittedAt?: string
}
export type ChangeRecord = {
  id: string
  entity: '假別' | '班表' | '排休' | '打卡' | '打卡點' | '補打卡' | '工作日誌'
  employeeId: string
  date: string
  before: string
  after: string
  reason: string
  actor: string
  at: string
}
export type ClockAction = '上班' | '下班'
export type ClockEvent = {
  id: string
  employeeId: string
  workDate: string
  action: ClockAction
  occurredAt: string
  time: string
  clockPointId: string
  method: ClockMethod
  deviceValidation: '通過' | '未通過' | '未記錄'
  pointAuthorization: '通過' | '未授權' | '未記錄'
  scheduleResult: string
  source: '員工打卡' | '人工新增'
  actor: string
  reason: string
}
export type ClockCorrection = {
  id: string
  employeeId: string
  workDate: string
  action: ClockAction
  requestedTime: string
  reason: string
  attachments: string[]
  status: '待審核' | '已核准' | '已駁回' | '已撤回'
  requestedAt: string
  reviewer: string
  opinion: string
  decidedAt: string
  approvedTime: string
}
export type LeaveLedgerEntry = {
  id: string
  employeeId: string
  leaveTypeId: string
  requestId: string
  hours: number
  action: '額度給予' | '核准扣除' | '撤銷返還'
  actor: string
  at: string
  note: string
}
export type CompanyCalendar = {
  company: string
  timezone: 'Asia/Taipei'
  exceptions: { date: string; type: 'holiday' | 'work'; description: string }[]
}
export type WorkdaySource = {
  employeeId: string
  date: string
  outcome: 'work' | 'rest' | 'not-applicable'
  expectedStart: string | null
  expectedEnd: string | null
  minutes: number | null
  groupId: string
  timeSettingId: string
  calendarId: string
  assignmentId: string
  timezone: 'Asia/Taipei'
  reason: string
  fingerprint: string
  previewOnly: boolean
}
export type ExpectedWorkday = {
  id: string
  employeeId: string
  date: string
  currentRevisionId: string
}
export type WorkdayRevision = WorkdaySource & {
  id: string
  workdayId: string
  revision: number
  priorRevisionId: string
  generatedAt: string
  actor: string
}
export type WorkdayPreviewRow = {
  employeeId: string
  date: string
  category: '新增' | '不變' | '待更新' | '休息／放假' | '不適用' | '錯誤' | '已鎖定'
  reason: string
  candidate?: WorkdaySource
  previous?: WorkdayRevision
}
export type WorkdayQuery = { employees: string[]; from: string; to: string }
export type WorkdayPreview = { query: WorkdayQuery; rows: WorkdayPreviewRow[]; signature: string }
