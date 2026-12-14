import type { AppRouteRecord } from '@/types/router'

export interface MenuEntry {
  path: string
  title: string
  icon?: string
  children: MenuEntry[]
}
export interface MenuSection {
  path: string
  title: string
  entries: MenuEntry[]
}

export function workspaceSections(
  roots: AppRouteRecord[],
  allowed: (path: string) => boolean = () => true
) {
  function entries(routes: AppRouteRecord[], parent: string): MenuEntry[] {
    return routes.flatMap((route) => {
      const path = route.path.startsWith('/') ? route.path : parent + '/' + route.path
      if (route.meta.isHide || (route.redirect && !route.children?.length)) return []
      const children = entries(route.children ?? [], path)
      if (route.children?.length ? !children.length : !allowed(path)) return []
      return [{ path, title: route.meta.title, icon: route.meta.icon, children }]
    })
  }
  const separateHome=roots.some(r=>r.path==='/home')
  const sections: MenuSection[] = []
  for (const root of entries(roots, '')) {
    const dashboard = separateHome ? undefined : root.children.find((entry) => entry.path === '/hr/dashboard')
    if (dashboard) sections.unshift({ path: 'home', title: '首頁', entries: [dashboard] })
    const items = root.children.length
      ? root.children.filter((entry) => entry !== dashboard)
      : [root]
    if (items.length) sections.push({ path: root.path, title: root.title, entries: items })
  }
  return sections
}
export function matchesMenuPath(path: string, entry: string) {
  return path === entry || path.startsWith(entry + '/')
}
