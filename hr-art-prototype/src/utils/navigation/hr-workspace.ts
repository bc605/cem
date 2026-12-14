import type { HrRole } from '@/api/hr/permissions'
import { canVisit } from '@/api/hr/permissions'
import type { AppRouteRecord } from '@/types/router'

const HIDDEN_WORKSPACE_PATHS = new Set(['/hr/access-denied', '/hr/dev-tools', '/hr/payroll', '/hr/system', '/hr/reports'])

function joinRoutePath(parentPath: string, childPath: string): string {
  if (childPath.startsWith('/')) return childPath
  return `${parentPath.replace(/\/$/, '')}/${childPath}`.replace(/\/{2,}/g, '/')
}

export function isHrWorkspaceTabAllowed(role: HrRole, path: string): boolean {
  const normalized = path.split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase()
  if (HIDDEN_WORKSPACE_PATHS.has(normalized) || normalized.startsWith('/hr/attendance/')) return false
  if (!normalized.startsWith('/hr/')) return true
  return canVisit(role, normalized)
}

export function filterHrMenuForRole(
  menus: AppRouteRecord[],
  role: HrRole,
  parentPath = ''
): AppRouteRecord[] {
  return menus.flatMap((menu) => {
    const fullPath = joinRoutePath(parentPath, menu.path)
    const children = menu.children ? filterHrMenuForRole(menu.children, role, fullPath) : undefined
    const isHrRoot = fullPath === '/hr'
    const allowed =
      isHrRoot ||
      Boolean(children?.length) ||
      !fullPath.startsWith('/hr/') ||
      canVisit(role, fullPath)

    if (!allowed || (menu.children?.length && !children?.length)) return []
    return [{ ...menu, ...(children ? { children } : {}) }]
  })
}
