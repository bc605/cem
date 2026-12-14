import { AppRouteRecord } from '@/types/router'
import { hrRoutes } from './hr'

import { financeRoutes, masterRoutes, serviceAssetsRoutes, administrationRoutes } from './workbench'

/**
 * 导出所有模块化路由
 */
export const routeModules: AppRouteRecord[] = [hrRoutes, financeRoutes, masterRoutes, serviceAssetsRoutes, administrationRoutes]
