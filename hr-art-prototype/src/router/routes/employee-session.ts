import type { RouteRecordRaw } from 'vue-router'
import { employeePages } from './portal'
import { may, signedIn } from '@/api/hr/session'
const payroll = () => import('@/views/hr/payroll/monthly.vue')
const schedule = () => import('@/views/hr/schedule/live-schedule.vue')
export const formalPages = [
  ...employeePages,
  {
    path: '/hr/people/leave-records',
    name: 'HrLeaveReview',
    meta: { title: '請假紀錄', permission: 'attendance.view' },
    component: () => import('@/views/employee/session/leave.vue')
  },
  {
    path: '/hr/people/schedule-review',
    name: 'HrScheduleReview',
    meta: { title: '排班審核', permission: 'attendance.review' },
    component: schedule
  },
  {
    path: '/hr/attendance-settings/schedule',
    name: 'HrScheduleManage',
    meta: { title: '排班管理', permission: 'schedule.publish' },
    component: schedule
  },
  {
    path: '/hr/payroll/monthly',
    name: 'HrPayrollMonthly',
    meta: { title: '薪資作業', permission: 'payroll.view' },
    component: payroll
  },
  {
    path: '/hr/payroll/records',
    name: 'HrPayrollRecords',
    meta: { title: '薪資紀錄', permission: 'payroll.view' },
    component: payroll
  }
] satisfies RouteRecordRaw[]
export function allowedPage(meta: Record<string, unknown>) {
  return (
    (!meta.permission || may(String(meta.permission))) &&
    (!meta.team || !!signedIn.value?.leader) && (!meta.scheduled || !!signedIn.value?.scheduled)
  )
}
export const sessionRoutes: RouteRecordRaw[] = [
  {
    path: '/auth/login',
    name: 'EmployeeLogin',
    component: () => import('@/views/employee/session/login.vue')
  },
  {
    path: '/',
    component: () => import('@/views/employee/session/layout.vue'),
    redirect: '/employee/home',
    children: [
      ...formalPages,
      {
        path: '/employee/requests/expenses/:id',
        name: 'MyExpense',
        component: () => import('@/views/finance/claim-detail.vue')
      }
    ]
  },
  { path: '/403', name: 'Forbidden', component: () => import('@/views/exception/403/index.vue') },
  { path: '/:pathMatch(.*)*', redirect: '/403' }
]
