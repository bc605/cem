import type { RouteRecordRaw } from 'vue-router'
import { adminMay } from '@/api/admin'

export const adminPages = [
  {
    path: '/workspace',
    name: 'AdminWorkspace',
    meta: { title: '儀表板', permission: 'workspace' },
    component: () => import('@/views/workbench/admin-home.vue')
  },
  ...[
    ['companies', '公司管理'],
    ['departments', '部門管理'],
    ['teams', '組別管理'],
    ['positions', '職務管理'],
    ['chart', '組織架構圖']
  ].map(([kind, title]) => ({
    path: '/hr/organization/' + kind,
    name: 'AdminOrg-' + kind,
    meta: { title, permission: 'organization.view' },
    component: () => import('@/views/workbench/admin-organization.vue')
  })),
  {
    path: '/hr/people/employees',
    name: 'AdminPeople',
    meta: { title: '人員列表', permission: 'people.view' },
    component: () => import('@/views/workbench/admin-people.vue')
  },
  ...[
    ['clock', '打卡紀錄'],
    ['leave-records', '請假紀錄'],
    ['worklogs', '工作日誌'],
    ['changes', '任職異動'],
    ['schedule-review', '排班審核']
  ].map(([kind, title]) => ({
    path: '/hr/people/' + kind,
    name: 'AdminRecords-' + kind,
    meta: { title, permission: kind === 'changes' ? 'people.view' : 'attendance.view' },
    props: { kind, title },
    component: () => import('@/views/workbench/admin-people-records.vue')
  })),
  {
    path: '/hr/people/employees/:id',
    name: 'AdminPerson',
    meta: { title: '員工主檔', permission: 'people.view' },
    component: () => import('@/views/workbench/admin-people.vue')
  },
  ...[
    ['clock-points', '打卡點設定', 'point'],
    ['leave-types', '假別管理', 'leave'],
    ['annual-leave', '特休管理', 'annual'],
    ['shifts', '值班管理', 'duty'],
    ['schedule', '排班管理', 'schedule']
  ].map(([path, title, kind]) => ({
    path: '/hr/attendance-settings/' + path,
    name: 'AdminAttendance-' + kind,
    meta: { title, permission: 'attendance.view' },
    props: { kind },
    component: () => import('@/views/workbench/admin-attendance.vue')
  })),
  ...['projects', 'customers'].map((kind) => ({
    path: '/master-data/' + kind,
    name: 'AdminMaster-' + kind,
    meta: { title: kind === 'projects' ? '專案管理' : '客戶管理', permission: kind + '.view' },
    component: () => import('@/views/workbench/master-records.vue')
  })),
  {
    path: '/hr/dashboard',
    name: 'HrDashboard',
    meta: { title: '人事首頁', permission: 'hr.overview' },
    component: () => import('@/views/hr/dashboard/live-dashboard.vue')
  },
  ...[
    ['monthly', '薪資作業', 'HrPayrollMonthly'],
    ['records', '薪資紀錄', 'HrPayrollRecords']
  ].map(([path, title, name]) => ({
    path: '/hr/payroll/' + path,
    name,
    meta: { title, permission: 'payroll.view' },
    component: () => import('@/views/hr/payroll/monthly.vue')
  })),
  ...[
    ['feedback', '意見箱管理', 'feedback.view'],
    ['notifications', '通知設定', 'notices.view'],
    ['audit', '操作日誌', 'activity.view']
  ].map(([path, title, permission]) => ({
    path: '/administration/' + path,
    name: 'AdminOps-' + path,
    meta: { title, permission: permission! },
    component: () => import('@/views/workbench/office-operations.vue')
  })),
  ...[
    ['announcements', '公告管理', 'content.view'],
    ['handbooks', '員工守則', 'content.view'],
    ['calendar', '行事曆管理', 'calendar.view']
  ].map(([path, title, permission]) => ({
    path: '/administration/' + path,
    name: 'AdminOffice-' + path,
    meta: { title, permission: permission! },
    component: () => import('@/views/workbench/office-content.vue')
  })),
  ...[
    ['subjects', '科目管理', 'subjects.view'],
    ['cash-records', '收支管理', 'cash.view']
  ].map(([path, title, permission]) => ({
    path: '/finance/' + path,
    name: 'AdminFinance-' + path,
    meta: { title, permission: permission! },
    props: { kind: path },
    component: path === 'cash-records'
      ? () => import('@/views/finance/simple-cashbook.vue')
      : () => import('@/views/finance/admin-register.vue')
  })),
  {
    path: '/finance/reports',
    name: 'FinanceReports',
    meta: { title: '財報管理', permission: 'reports.view' },
    component: () => import('@/views/finance/reports.vue')
  },
  {
    path: '/finance/dashboard',
    name: 'FinanceDashboard',
    meta: { title: '財務首頁', permission: 'finance.overview' },
    component: () => import('@/views/finance/dashboard.vue')
  },
  {
    path: '/finance/cash-management',
    name: 'FinanceAccountsPayments',
    meta: { title: '戶頭管理', permission: 'bank.view' },
    component: () => import('@/views/finance/cash-management.vue')
  },
  {
    path: '/finance/expense-claims',
    name: 'FinanceInternalClaims',
    meta: { title: '請款管理', permission: 'expense.view' },
    component: () => import('@/views/finance/claims.vue')
  },
  {
    path: '/finance/expense-claims/:id',
    name: 'AdminClaimDetail',
    meta: { title: '請款明細', permission: 'expense.view' },
    component: () => import('@/views/finance/claim-detail.vue')
  },
  {
    path: '/administration/users',
    name: 'AdminAccounts',
    meta: { title: '帳號管理', permission: 'system.users.view' },
    component: () => import('@/views/workbench/admin-accounts.vue')
  },
  {
    path: '/administration/users/:id',
    name: 'AdminAccountDetail',
    meta: { title: '帳號明細', permission: 'system.users.view' },
    component: () => import('@/views/workbench/admin-accounts.vue')
  },
  {
    path: '/administration/permission-groups',
    name: 'AdminGroups',
    meta: { title: '角色管理', permission: 'system.groups.view' },
    component: () => import('@/views/workbench/admin-groups.vue')
  },
  {
    path: '/administration/permission-groups/:id',
    name: 'AdminGroupDetail',
    meta: { title: '群組明細', permission: 'system.groups.view' },
    component: () => import('@/views/workbench/admin-groups.vue')
  }
] satisfies RouteRecordRaw[]
export const adminHome = () => '/workspace'
export const adminRoutes: RouteRecordRaw[] = [
  {
    path: '/auth/login',
    name: 'AdminLogin',
    component: () => import('@/views/workbench/admin-login.vue')
  },
  {
    path: '/',
    component: () => import('@/views/workbench/admin-layout.vue'),
    children: [
      {
        path: '',
        name: 'AdminLanding',
        component: () => import('@/views/workbench/admin-home.vue')
      },
      { path: '/finance', redirect: '/finance/dashboard' },
      ...adminPages
    ]
  },
  {
    path: '/403',
    name: 'AdminForbidden',
    component: () => import('@/views/workbench/admin-denied.vue')
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'AdminUnavailable',
    component: () => import('@/views/workbench/admin-denied.vue')
  }
]
