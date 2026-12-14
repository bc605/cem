import { adminPages } from '@/router/routes/admin-session'
import { adminMay } from '@/api/admin'
import type { AppRouteRecord } from '@/types/router'
import { matchesMenuPath } from './workspace-sections'

// A branch contains only pages registered by the authenticated router.
export function adminMenu() {
  const pages = new Map(
    adminPages.filter((p) => adminMay(p.meta.permission)).map((p) => [p.path, p])
  )
  function leaf(path: string, icon: string): AppRouteRecord[] {
    const page = pages.get(path)
    return page
      ? [{ path, name: page.name, meta: { ...page.meta, icon: 'ri:' + icon, keepAlive: false } }]
      : []
  }
  function branch(
    path: string,
    title: string,
    children: AppRouteRecord[],
    icon = 'menu-2-fill'
  ): AppRouteRecord[] {
    return children.length
      ? [{ path, name: 'section-' + path, meta: { title, icon: 'ri:' + icon }, children }]
      : []
  }
  const hr = (path: string, title: string, icon: string, items: string[][]) =>
    branch(
      '/hr/' + path,
      title,
      items.flatMap(([slug, i]) => leaf('/hr/' + path + '/' + slug, i!)),
      icon
    )
  return [
    ...branch('/home', '首頁', leaf('/workspace', 'dashboard-line')),
    ...branch('/hr', '人事管理', [
      ...leaf('/hr/dashboard', 'dashboard-line'),
      ...hr('organization', '組織管理', 'building-line', [
        ['companies', 'building-2-line'],
        ['departments', 'node-tree'],
        ['teams', 'group-line'],
        ['positions', 'briefcase-line'],
        ['chart', 'organization-chart']
      ]),
      ...hr('people', '人員管理', 'user-line', [
        ['employees', 'user-search-line'],
        ['clock', 'fingerprint-line'],
        ['leave-records', 'calendar-check-line'],
        ['worklogs', 'book-open-line'],
        ['changes', 'user-follow-line'],
        ['schedule-review', 'calendar-schedule-line']
      ]),
      ...hr('attendance-settings', '出勤設定', 'settings-4-line', [
        ['clock-points', 'map-pin-line'],
        ['shifts', 'time-line'],
        ['leave-types', 'calendar-line'],
        ['annual-leave', 'sun-line'],
        ['schedule', 'calendar-schedule-line']
      ]),
      ...hr('payroll', '薪資管理', 'wallet-3-line', [
        ['monthly', 'calculator-line'],
        ['records', 'file-list-3-line']
      ])
    ]),
    ...branch('/finance', '財務管理', [
      ...leaf('/finance/dashboard', 'dashboard-line'),
      ...leaf('/finance/cash-management', 'wallet-3-line'),
      ...leaf('/finance/subjects', 'book-open-line'),
      ...leaf('/finance/expense-claims', 'file-list-3-line'),
      ...leaf('/finance/cash-records', 'calculator-line'),
      ...leaf('/finance/reports', 'bar-chart-line')
    ]),
    ...branch('/master-data', '業務管理', [
      ...leaf('/master-data/projects', 'briefcase-line'),
      ...leaf('/master-data/customers', 'contacts-line')
    ]),
    ...branch('/system', '系統管理', [
      ...leaf('/administration/announcements', 'megaphone-line'),
      ...leaf('/administration/handbooks', 'book-open-line'),
      ...leaf('/administration/calendar', 'calendar-line'),
      ...leaf('/administration/notifications', 'notification-3-line'),
      ...leaf('/administration/feedback', 'mail-open-line')
    ]),
    ...branch('/administration', '管理員管理', [
      ...leaf('/administration/permission-groups', 'shield-user-line'),
      ...leaf('/administration/users', 'user-settings-line'),
      ...leaf('/administration/audit', 'history-line')
    ])
  ]
}

export function menuTrail(nodes: AppRouteRecord[], path: string): AppRouteRecord[] {
  for (const node of nodes) {
    if (node.children?.length) {
      const trail = menuTrail(node.children, path)
      if (trail.length) return [node, ...trail]
    } else if (matchesMenuPath(path, node.path)) return [node]
  }
  return []
}
