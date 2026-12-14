import type { AppRouteRecord } from '@/types/router'

export const hrRoutes: AppRouteRecord = {
  name: 'Hr',
  path: '/hr',
  component: '/index/index',
  meta: { title: 'HR 人事', icon: 'ri:team-line', roles: ['R_SUPER', 'R_ADMIN'] },
  children: [
    {
      path: 'access-denied',
      name: 'HrAccessDenied',
      component: '/hr/access-denied',
      meta: { title: '無權限', isHide: true, isHideTab: true, keepAlive: false }
    },
    {
      path: 'dashboard',
      name: 'HrDashboard',
      component: '/hr/dashboard',
      meta: { title: '人事儀表板', icon: 'ri:dashboard-line', keepAlive: false }
    },
    {
      path: 'organization',
      name: 'HrOrganizationGroup',
      component: '',
      meta: { title: '組織管理', icon: 'ri:building-line' },
      children: [
        {
          path: 'companies',
          name: 'HrCompanies',
          component: '/hr/organization',
          meta: { title: '公司管理', icon: 'ri:building-2-line', keepAlive: true }
        },
        {
          path: 'departments',
          name: 'HrDepartments',
          component: '/hr/organization',
          meta: { title: '部門管理', icon: 'ri:node-tree', keepAlive: true }
        },
        {
          path: 'teams',
          name: 'HrTeams',
          component: '/hr/organization',
          meta: { title: '組別管理', icon: 'ri:group-line', keepAlive: true }
        },
        {
          path: 'positions',
          name: 'HrPositions',
          component: '/hr/positions',
          meta: { title: '職務管理', icon: 'ri:briefcase-line', keepAlive: false }
        },
        {
          path: 'chart',
          name: 'HrOrganizationChart',
          component: '/hr/organization',
          meta: { title: '組織架構圖', icon: 'ri:organization-chart', keepAlive: true }
        }
      ]
    },
    {
      path: 'people',
      name: 'HrPeopleGroup',
      component: '',
      meta: { title: '人員管理', icon: 'ri:user-line' },
      children: [
        {
          path: 'employees',
          name: 'HrEmployees',
          component: '/hr/employees',
          meta: { title: '人員列表', icon: 'ri:user-search-line', keepAlive: true }
        },
        {
          path: 'clock',
          name: 'HrClock',
          component: '/hr/attendance-management',
          meta: { title: '打卡紀錄', icon: 'ri:fingerprint-line', keepAlive: true }
        },
        {
          path: 'leave-records',
          name: 'HrLeaveReview',
          component: '/hr/attendance-management',
          meta: { title: '請假紀錄', icon: 'ri:calendar-check-line', keepAlive: true }
        },
        {
          path: 'worklogs',
          name: 'HrWorkLogs',
          component: '/hr/attendance-management',
          meta: { title: '工作日誌', icon: 'ri:book-open-line', keepAlive: true }
        },
        {
          path: 'changes',
          name: 'HrEmploymentChanges',
          component: '/hr/employment-changes',
          meta: { title: '任職異動', icon: 'ri:user-follow-line', keepAlive: true }
        },
        {
          path: 'schedule-review',
          name: 'HrScheduleReview',
          component: '/hr/schedule/live-schedule',
          meta: { title: '排班審核', icon: 'ri:calendar-check-line', keepAlive: true }
        },
        {
          path: 'accounts',
          name: 'HrAccountsLegacy',
          component: '/hr/legacy-redirect',
          redirect: '/hr/people/employees',
          meta: { title: '帳號舊網址', isHide: true, isHideTab: true }
        },
        {
          path: 'employees/:id',
          name: 'HrEmployeeProfile',
          component: '/hr/employee-profile',
          meta: { title: '員工主檔', isHide: true, keepAlive: false }
        }
      ]
    },
    {
      path: 'attendance-settings',
      name: 'HrAttendanceSettingsGroup',
      component: '',
      meta: { title: '出勤設定', icon: 'ri:settings-4-line' },
      children: [
        {
          path: 'clock-points',
          name: 'HrClockPointSettings',
          component: '/hr/attendance-settings',
          meta: { title: '打卡點設定', icon: 'ri:map-pin-line', keepAlive: true }
        },
        {
          path: 'leave-types',
          name: 'HrLeaveTypeSettings',
          component: '/hr/attendance-settings',
          meta: { title: '假別管理', icon: 'ri:calendar-event-line', keepAlive: true }
        },
        {
          path: 'annual-leave',
          name: 'HrAnnualLeave',
          component: '/hr/annual-leave',
          meta: { title: '特休管理', icon: 'ri:sun-line', keepAlive: true }
        },
        {
          path: 'shifts',
          name: 'HrShiftManagement',
          component: '/hr/attendance-settings',
          meta: { title: '值班管理', icon: 'ri:time-line', keepAlive: true }
        },
        {
          path: 'schedule',
          name: 'HrScheduleManagement',
          component: '/hr/schedule/live-schedule',
          meta: { title: '排班管理', icon: 'ri:calendar-schedule-line', keepAlive: true }
        }
      ]
    },
    {
      path: 'payroll', name: 'HrPayrollGroup', component: '',
      meta: { title: '薪資管理', icon: 'ri:wallet-3-line' },
      children: [
        {path:'monthly',name:'HrPayrollMonthly',component:'/hr/payroll/monthly',meta:{title:'薪資作業',icon:'ri:calculator-line',keepAlive:false}},
        {path:'records',name:'HrPayrollRecords',component:'/hr/payroll/monthly',meta:{title:'薪資紀錄',icon:'ri:file-list-3-line',keepAlive:false}}
      ]
    },
    {
      path: 'attendance/workdays',
      name: 'HrWorkdaysLegacy',
      component: '/hr/legacy-redirect',
      redirect: '/hr/attendance-settings/schedule',
      meta: { title: '應出勤日', isHide: true, isHideTab: true }
    },
    {
      path: 'attendance/leave-review',
      name: 'HrLeaveReviewLegacy',
      component: '/hr/legacy-redirect',
      redirect: '/hr/people/leave-records',
      meta: { title: '假別審核', isHide: true, isHideTab: true }
    },
    {
      path: 'attendance/schedule',
      name: 'HrOldSchedulePath',
      component: '/hr/legacy-redirect',
      redirect: '/hr/attendance-settings/schedule',
      meta: { title: '排班管理', isHide: true, isHideTab: true }
    },
    {
      path: 'attendance/schedule-review',
      name: 'HrOldReviewPath',
      component: '/hr/legacy-redirect',
      redirect: '/hr/people/schedule-review',
      meta: { title: '排班審核', isHide: true, isHideTab: true }
    },
    {
      path: 'schedule',
      name: 'HrScheduleLegacy',
      component: '/hr/legacy-redirect',
      redirect: '/hr/attendance-settings/schedule',
      meta: { title: '舊排班網址', isHide: true, isHideTab: true }
    },
    {
      path: 'leave',
      name: 'HrLeaveLegacy',
      component: '/hr/legacy-redirect',
      redirect: '/hr/people/leave-records',
      meta: { title: '舊假勤網址', isHide: true, isHideTab: true }
    },
    {
      path: 'audit',
      name: 'HrAudit',
      component: '/hr/audit',
      meta: { title: '規格與稽核', isHide: true, keepAlive: false }
    }
  ]
}
