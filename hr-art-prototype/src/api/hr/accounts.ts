import type { AccountAction, AccountStatus, HrState } from '@/types/hr'
import { assertPermission, type HrRole } from './permissions'
export const accountActions: AccountAction[] = [
  '建立',
  '重新啟用',
  '啟用',
  '停用',
  '解鎖',
  '重設',
  '模擬鎖定',
  '模擬登入'
]
export const accountStates: AccountStatus[] = ['未建立', '待啟用', '啟用', '鎖定', '停用']
export const accountStatus = (s: HrState, id: string): AccountStatus =>
  s.accounts.find((a) => a.employeeId === id)?.status || '未建立'
export const allowedAccountStates: Record<AccountAction, AccountStatus[]> = {
  建立: ['未建立'],
  重新啟用: ['停用'],
  啟用: ['待啟用'],
  停用: ['待啟用', '啟用', '鎖定'],
  解鎖: ['鎖定'],
  重設: ['啟用'],
  模擬鎖定: ['啟用'],
  模擬登入: ['啟用']
}

export function accountCommand(
  s: HrState,
  role: HrRole,
  id: string,
  action: AccountAction,
  reason = '',
  confirmed = false
) {
  assertPermission(role, 'accounts')
  if (!s.employees.some((e) => e.id === id)) throw Error('員工不存在；未保存，請重新選擇人員')
  const account = s.accounts.find((a) => a.employeeId === id),
    before = accountStatus(s, id)
  const now = new Date().toISOString()
  const reject = (message: string): never => {
    s.accountAudit.unshift({
      at: now,
      actor: role,
      employeeId: id,
      action,
      before,
      after: before,
      reason: reason.trim() || message,
      outcome: '拒絕'
    })
    throw Error(message + '；帳號未變更，已記錄拒絕事件')
  }
  if (!accountActions.includes(action)) reject('操作不存在，請重新選擇')
  if (['停用', '解鎖', '重設'].includes(action) && (!confirmed || !reason.trim()))
    reject('需二次確認並填寫原因，請重新操作')
  if (!allowedAccountStates[action].includes(before))
    reject(
      action === '建立'
        ? '帳號已存在，不可重複建立，請使用啟用或重設'
        : `帳號${before}不可${action}，請先${before === '停用' ? '重新啟用' : before === '待啟用' ? '啟用' : before === '鎖定' ? '由管理者解鎖' : '建立帳號'}`
    )
  let after = before
  if (action === '建立') {
    after = '待啟用'
    s.accounts.push({
      id: crypto.randomUUID(),
      employeeId: id,
      identifier: id,
      status: '待啟用',
      createdAt: now,
      lastLogin: '',
      lastReset: ''
    })
  } else if (account) {
    if (action === '啟用' || action === '解鎖') account.status = '啟用'
    if (action === '重新啟用') account.status = '待啟用'
    if (action === '停用') account.status = '停用'
    if (action === '模擬鎖定') account.status = '鎖定'
    if (action === '重設') account.lastReset = now
    if (action === '模擬登入') account.lastLogin = now
    after = account.status
  }
  s.accountAudit.unshift({
    at: now,
    actor: role,
    employeeId: id,
    action,
    before,
    after,
    reason: reason.trim() || '本機模擬操作',
    outcome: '成功'
  })
}
