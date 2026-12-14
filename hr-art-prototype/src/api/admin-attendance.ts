import { inject, provide, type InjectionKey } from 'vue'
import { ElMessageBox } from 'element-plus'
import { z } from 'zod'
import { adminCall, adminScope } from './admin'
import { attendanceApi, createAttendanceApi } from './hr/attendance-settings'
import type { request } from './hr/backend-core'
export type Scope = { companyId: number | null; departmentId?: number | null }
const context: InjectionKey<ReturnType<typeof createContext>> = Symbol('出勤管理')
export const getScopes = () =>
  adminCall(
    z.array(
      z.object({
        companyId: z.number().nullable(),
        company: z.string(),
        departmentId: z.number().nullable(),
        department: z.string().nullable(),
      })
    ),
    'hr/attendance/scopes'
  )
export const getCandidates = () =>
  adminCall(
    z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        dutyName: z.string(),
        starts: z.string(),
        ends: z.string().nullable(),
      })
    ),
    'hr/attendance/candidates'
  )
function createContext(owner: () => Scope, employeeId?: () => string) {
  const transport: typeof request = async (schema, path, init) => {
    const method = init?.method
    let data = init?.body ? JSON.parse(String(init.body)) : undefined
    if (!data && employeeId && ['settings', 'annual-policies'].includes(path))
      path += '?' + new URLSearchParams({ employeeId: employeeId() })
    if (data && path !== 'test-point') {
      if (method === 'PUT' && /^settings\/\d+$/.test(path)) {
        data.id = Number(path.split('/')[1])
        path = 'settings'
      }
      if (!data.reason && !data.opinion) {
        const answer = await ElMessageBox.prompt('請輸入本次異動的原因', '確認異動', {
          inputPattern: /\S/,
          inputErrorMessage: '請填寫原因',
          inputValidator: (v: string) => v.trim().length <= 500 || '原因最多 500 字',
          confirmButtonText: '確認儲存',
          cancelButtonText: '取消',
        })
        if (path === 'schedule-days/decision') data.opinion = answer.value.trim()
        else data.reason = answer.value.trim()
      }
      if (['settings', 'annual-policies'].includes(path)) Object.assign(data, owner())
    }
    if (employeeId && path.startsWith('employee-access')) {
      const base = 'hr/employees/' + encodeURIComponent(employeeId()) + '/attendance'
      if (!data)
        return adminCall(
          schema,
          base +
            (path.includes('/history')
              ? '/history'
              : '?asOf=' + new URLSearchParams(path.split('?')[1]).get('date'))
        )
      return adminCall(schema, base + '/versions', {
        effectiveFrom: data.date,
        pointVersionIds: data.points,
        leaveGroupVersionIds: data.leaves,
        annualRuleVersionId: data.annualId,
        dutyVersionId: data.dutyId,
        dutyEnd: data.dutyEnds,
        isRemote: data.remote,
        remoteTo: data.remoteUntil,
        reason: data.reason,
        previousStart: data.previousStart,
        previousDuty: data.previousDuty,
        expectedVersion: data.revision,
      })
    }
    return adminCall(schema, 'hr/attendance/' + path, data)
  }
  return {
    api: createAttendanceApi(transport, ''),
    owner,
    can: (key: string, row = owner()) =>
      row.companyId != null && adminScope(key, row.companyId, row.departmentId ?? null),
    matches: (row: { companyId?: number | null; departmentId?: number | null }) =>
      (row.companyId ?? null) === owner().companyId &&
      (row.departmentId ?? null) === (owner().departmentId ?? null),
  }
}
export function provideAttendance(owner: () => Scope, employeeId?: () => string) {
  provide(context, createContext(owner, employeeId))
}
export const useAttendanceContext = () => inject(context, null)
export const useAttendanceApi = () => useAttendanceContext()?.api ?? attendanceApi
