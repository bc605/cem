import { accountStatus } from '@/api/hr/accounts'
import type { HrState } from '@/types/hr'

export function buildPeopleReport(state: HrState) {
  const departments = new Map<string, { department: string; active: number; inactive: number }>()
  state.employees.forEach((employee) => {
    const row = departments.get(employee.dept) ?? {
      department: employee.dept || '未分部門',
      active: 0,
      inactive: 0
    }
    if (employee.status === '在職') row.active += 1
    else row.inactive += 1
    departments.set(employee.dept, row)
  })

  return {
    summary: {
      active: state.employees.filter((employee) => employee.status === '在職').length,
      inactive: state.employees.filter((employee) => employee.status !== '在職').length,
      enabledAccounts: state.employees.filter(
        (employee) => accountStatus(state, employee.id) === '啟用'
      ).length,
      pendingAttendance: state.attendance.filter((record) => record.status === '待審核').length
    },
    departments: [...departments.values()],
    recentChanges: [...state.employmentEvents]
      .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))
      .slice(0, 10)
      .map((event) => ({
        effectiveDate: event.effectiveDate,
        employee:
          state.employees.find((employee) => employee.id === event.employeeId)?.name ||
          event.employeeId,
        type: event.type,
        reason: event.reason,
        actor: event.actor
      }))
  }
}
