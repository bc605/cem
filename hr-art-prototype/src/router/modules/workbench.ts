import type { AppRouteRecord } from '@/types/router'

export function page(path: string, name: string, title: string, icon: string, view = 'planned'): AppRouteRecord {
  return { path, name, component: '/workbench/' + view, meta: { title, icon: 'ri:' + icon + '-line', keepAlive: false } }
}

export const financePages = [
  { ...page('dashboard', 'FinanceDashboard', '財務首頁', 'dashboard'), component:'/finance/dashboard' },
  { ...page('expense-claims', 'FinanceInternalClaims', '內部請款', 'file-list-3'), component:'/finance/claims' },
  {...page('billing-forms', 'FinanceClientInvoices', '對客請款單', 'briefcase'),component:'/finance/billing-forms'},
  {...page('cash-management', 'FinanceAccountsPayments', '帳戶與收付款', 'wallet-3'),component:'/finance/cash-management'},
  { ...page('accounting', 'FinanceAccountingClose', '會計與月結', 'book-open'),component:'/finance/accounting' },
  { ...page('reports', 'FinanceReports', '收支與報表', 'bar-chart'),component:'/finance/reports' }
]

export const financeRoutes: AppRouteRecord = {
  path: '/finance', name: 'Finance', component: '/index/index',
  meta: { title: '財務管理', icon: 'ri:wallet-3-line', roles: ['R_SUPER', 'R_ADMIN'] },
  children: [...financePages, { path: 'expense-claims/:id', name:'FinanceClaimDetail', component:'/finance/claim-detail', meta:{title:'請款明細',isHide:true} }] 
}

export const masterRoutes: AppRouteRecord = {
  path:'/master-data', name:'MasterData', component:'/index/index', meta:{title:'基礎資料',icon:'ri:database-2-line',roles:['R_SUPER','R_ADMIN']},
  children:[page('projects','CrmProjects','專案建檔','briefcase','master-records'),page('customers','CrmCustomers','客戶建檔','contacts','master-records')]
}
export const serviceAssetsRoutes: AppRouteRecord = {
  path: '/service-assets', name: 'ServiceAssets', component: '/index/index',
  meta: { title: '網域與帳號', icon: 'ri:global-line', roles: ['R_SUPER','R_ADMIN'] },
  children: [
    page('domains', 'DomainList', '網域清單', 'global', 'service-assets'),
    page('subscriptions', 'ServiceSubscriptions', '服務帳號與訂閱', 'key-2', 'service-assets'),
    page('renewals', 'Renewals', '續約提醒', 'calendar-event', 'service-assets')
  ]
}
export const administrationRoutes: AppRouteRecord = {
  path: '/administration', name: 'Administration', component: '/index/index',
  meta: { title: '系統管理', icon: 'ri:settings-3-line', roles: ['R_SUPER','R_ADMIN'] },
  children: [
    page('users', 'AdminAccounts', '管理員帳號', 'user-settings', 'records'),
    page('permission-groups', 'AdminGroups', '管理員權限群組', 'shield-user'),
    page('announcements', 'AdminAnnouncements', '公告與簽收', 'megaphone', 'office-content'),
    page('handbooks', 'AdminHandbooks', '員工守則', 'book-open', 'office-content'),
    page('calendar', 'AdminCalendar', '行事曆活動', 'calendar','office-content'),
    page('notifications', 'AdminNotifications', '通知設定', 'notification-3','office-operations'),
    page('feedback', 'AdminFeedback', '意見箱管理', 'mail-open', 'office-operations'),
    page('audit', 'AdminAudit', '操作紀錄', 'history', 'office-operations')
  ]
}
