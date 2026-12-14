import type { App } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import { formalIdentity, refreshSession } from '@/api/hr/session'
import { sessionRoutes, allowedPage } from './routes/employee-session'
import { staticRoutes } from './routes/staticRoutes'
import { adminMode, adminMay, refreshAdmin } from '@/api/admin'
import { adminHome, adminRoutes } from './routes/admin-session'
import { configureNProgress } from '@/utils/router'
import NProgress from 'nprogress'
import { useSettingStore } from '@/store/modules/setting'
import { setupBeforeEachGuard } from './guards/beforeEach'
import { setupAfterEachGuard } from './guards/afterEach'

// 创建路由实例
export const router = createRouter({
  history: createWebHashHistory(),
  routes: adminMode ? adminRoutes : formalIdentity ? sessionRoutes : staticRoutes
})

// 初始化路由
export function initRouter(app: App<Element>): void {
  configureNProgress() // 顶部进度条
  if (adminMode) {
    router.onError(() => NProgress.done())
    router.beforeEach(async to => {
      if (useSettingStore().showNprogress) NProgress.start()
      if (to.name === 'AdminLogin') return true
      try { await refreshAdmin() }
      catch { return {name:'AdminLogin',query:{next:to.fullPath}} }
      if (to.name === 'AdminLanding') return adminHome()
      return !to.meta.permission || adminMay(String(to.meta.permission)) || {name:'AdminForbidden'}
    })
    router.afterEach((to, _from, failure) => {
      NProgress.done()
      if (failure) return
      const title = to.meta.title || (to.name === 'AdminLogin' ? '後台登入' : '')
      document.title = title ? `${title} · 和光工作台` : '和光工作台'
    })
  } else if (formalIdentity) {
    router.beforeEach(async to => {
      if(to.name==='EmployeeLogin') return true
      try { await refreshSession() }
      catch { return {name:'EmployeeLogin',query:{next:to.fullPath}} }
      return allowedPage(to.meta) || {name:'Forbidden'}
    })
  } else {
    setupBeforeEachGuard(router)
    setupAfterEachGuard(router)
  }
  app.use(router)
}

// 主页路径，默认使用菜单第一个有效路径，配置后使用此路径
export const HOME_PAGE_PATH = ''
