import type { RouteLocationRaw } from 'vue-router'
import type { OrganizationUnit } from '@/types/hr'

// 正式後台只提供授權範圍內的組織。未回傳的人數不作零人顯示。
export interface ScopedBranch {
  unit: Pick<OrganizationUnit, 'type' | 'id' | 'code' | 'name' | 'status'>
  children: ScopedBranch[]
  caption?: string
  to?: RouteLocationRaw
}
