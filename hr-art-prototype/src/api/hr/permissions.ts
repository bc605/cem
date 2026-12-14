import type { HrState } from '@/types/hr'
export type HrRole = 'hr' | 'payroll' | 'admin'
export type HrPermission =
  | 'accounts'
  | 'people'
  | 'attendance'
  | 'settings'
  | 'payroll'
  | 'audit'
  | 'export'
  | 'reset'
// Only the local Vite prototype gets an all-access demonstration role. A built or
// remotely hosted app continues to use the normal grants below.
export const isLocalPrototypeDevelopment =
  import.meta.env?.DEV === true &&
  import.meta.env?.MODE === 'prototype' &&
  import.meta.env?.VITE_HR_MOCK === 'true' &&
  typeof window !== 'undefined' &&
  ['127.0.0.1', 'localhost'].includes(window.location.hostname)
export const hrRoles: { value: HrRole; label: string; description: string }[] = [
  {
    value: 'hr',
    label: '一般人資',
    description: '人員、共用出勤設定與出勤作業；不含薪資／銀行與整批匯出'
  },
  {
    value: 'payroll',
    label: '薪資人員',
    description: '薪資試算、個人本薪與薪資匯出；不含完整人事資料'
  },
  {
    value: 'admin',
    label: '系統管理員',
    description: '人事設定、操作稽核及非薪資匯出；不自動取得薪資／銀行權限'
  }
]
const grants: Record<HrRole, readonly HrPermission[]> = {
  hr: ['people', 'attendance', 'settings'],
  payroll: ['payroll', 'settings', 'export'],
  admin: ['accounts', 'people', 'attendance', 'settings', 'audit', 'export', 'reset']
}
export function can(role: HrRole, permission: HrPermission): boolean {
  if (isLocalPrototypeDevelopment && role === 'admin') return true
  return grants[role]?.includes(permission) ?? false
}
export function assertPermission(role: HrRole, permission: HrPermission): void {
  if (!can(role, permission)) throw Error('無權限：此模擬角色未獲授權執行此操作')
}
export function canVisit(role: HrRole, path: string): boolean {
  const page = path.split('?')[0].replace(/\/+$/, '').toLowerCase()
  if (page.endsWith('/dashboard')) return true
  if (page.includes('/people/employees/') && role === 'payroll') return true
  if (['/hr/people/schedule-review', '/hr/people/clock', '/hr/people/leave-records', '/hr/people/worklogs'].includes(page))
    return can(role, 'attendance')
  if (page.includes('/organization/') || page.includes('/people/')) return can(role, 'people')
  if (
    page.includes('/attendance/') ||
    page.includes('/attendance-settings/') ||
    page.endsWith('/schedule') ||
    page.endsWith('/reports')
  )
    return can(role, 'attendance')
  if (page === '/hr/payroll' || page.startsWith('/hr/payroll/')) return can(role, 'payroll')
  if (page.endsWith('/leave')) return can(role, 'settings')
  if (page.endsWith('/system') || page.endsWith('/audit')) return can(role, 'audit')
  return false
}
export function exportForRole(state: HrState, role: HrRole): unknown {
  assertPermission(role, 'export')
  if (role === 'payroll') return { payroll: state.payroll, adjustments: state.adjustments }
  if (isLocalPrototypeDevelopment && role === 'admin') return state
  // Allow-list projection: no salaries, free-text settings or entire before/after profiles.
  return {
    employees: state.employees.map((e) => ({
      id: e.id,
      name: e.name,
      dept: e.dept,
      workMode: e.workMode,
      from: e.from,
      to: e.to
    })),
    assignments: state.employeeVersions.map((v) => ({
      id: v.id,
      employeeId: v.employeeId,
      from: v.profile.from,
      to: v.profile.to,
      shift: v.profile.shift
    })),
    logs: state.logs.map((l) => ({ at: l.at, action: l.action }))
  }
}
