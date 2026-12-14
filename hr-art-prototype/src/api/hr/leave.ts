export type LeaveStatus = '待審核' | '已核准' | '已退回'

export interface LeaveApplication {
  id: string
  employee: string
  leaveType: string
  from: string
  to: string
  hours: number
  reason: string
  status: LeaveStatus
}

export interface LeaveLedgerEntry {
  at: string
  employee: string
  leaveType: string
  change: number
  note: string
}

export type LeaveInput = Omit<LeaveApplication, 'id' | 'status'>

export function createLeaveApplication(
  applications: LeaveApplication[],
  input: LeaveInput,
  id = `L-${Date.now()}`
): LeaveApplication {
  if (!input.employee) throw Error('請選擇員工')
  if (!input.leaveType) throw Error('請選擇假別')
  if (!input.reason.trim()) throw Error('請填寫請假原因')
  if (!input.from || !input.to || input.from > input.to) throw Error('請確認請假起訖日期')
  if (!Number.isFinite(input.hours) || input.hours <= 0) throw Error('請假時數必須大於零')

  const application: LeaveApplication = { ...input, id, status: '待審核' }
  applications.unshift(application)
  return application
}

export function reviewLeaveApplication(
  application: LeaveApplication,
  ledger: LeaveLedgerEntry[],
  approved: boolean,
  at = new Date().toISOString().slice(0, 10)
): void {
  if (application.status !== '待審核') throw Error('此申請已完成審核')
  application.status = approved ? '已核准' : '已退回'
  if (approved) {
    ledger.unshift({
      at,
      employee: application.employee,
      leaveType: application.leaveType,
      change: -application.hours,
      note: application.id
    })
  }
}
