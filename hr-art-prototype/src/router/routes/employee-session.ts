import type { RouteRecordRaw } from 'vue-router'
import { employeePages } from './portal'
import { may, signedIn } from '@/api/hr/session'
// Back-office screens belong exclusively to the independent administrator application.
export const formalPages = employeePages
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
