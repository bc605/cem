import { randomUUID } from 'node:crypto'
import { lockGrantChanges } from './admin-scope.js'
import type { Database } from './db.js'
import { permissions } from './access-policy.js'

type Range = { permission: string; company_id: number; department_id: number | null }
const business = permissions.filter((p) => p !== 'expense.allocate')
const key = (r: Range) => [r.permission, r.company_id, r.department_id ?? '*'].join('/')
function difference(wanted: Range[], actual: Range[]) {
  return wanted
    .filter(
      (w) =>
        !actual.some(
          (a) =>
            a.permission === w.permission &&
            a.company_id === w.company_id &&
            (a.department_id === null || a.department_id === w.department_id)
        )
    )
    .map(key)
    .sort()
}
// An operator supplies both identifiers. Never match on login/email or create an admin identity.
export function reconcileLegacyGrants(
  db: Database,
  employee: string,
  account: number,
  apply: boolean,
  operator: string
) {
  return db.transaction(async (tx) => {
    if (apply) await lockGrantChanges(tx)
    const [link] = await tx.query(
      `SELECT a.id FROM admin_accounts a JOIN employees e ON e.id=a.employee_id
      JOIN employee_credentials ec ON ec.employee_id=e.id WHERE a.id=$1 AND a.employee_id=$2 AND a.enabled AND ec.enabled
      AND e.status='active' AND e.hire_date<=(now() AT TIME ZONE 'Asia/Taipei')::date FOR UPDATE OF a,ec`,
      [account, employee]
    )
    if (!link) throw Error('請指定已連結的有效後台帳號及在職員工憑證')
    const legacy = await tx.query<Range & { id: number; imported: boolean; invalid: boolean }>(
      `SELECT l.*,m.account_id IS NOT NULL AS imported,
      (l.department_id IS NOT NULL AND d.id IS NULL) AS invalid FROM employee_access_grants l
      LEFT JOIN departments d ON d.id=l.department_id AND d.company_id=l.company_id
      LEFT JOIN legacy_admin_grant_imports m ON m.legacy_grant_id=l.id AND m.account_id=$2
      WHERE l.employee_id=$1 AND l.permission<>'expense.allocate' ORDER BY l.id`,
      [employee, account]
    )
    function transferable(l: (typeof legacy)[number]) {
      if (
        l.invalid ||
        !business.some((p) => p === l.permission) ||
        (l.permission.startsWith('master.') && l.department_id !== null)
      )
        return false
      const needsView = l.permission.startsWith('payroll.')
        ? 'payroll.view'
        : ['attendance.review', 'schedule.publish'].includes(l.permission)
          ? 'attendance.view'
          : ['expense.approve', 'expense.return'].includes(l.permission)
            ? 'expense.view'
            : l.permission === 'master.manage'
              ? 'master.view'
              : l.permission
      return (
        l.permission === needsView ||
        legacy.some(
          (v) =>
            v.permission === needsView &&
            v.company_id === l.company_id &&
            (v.department_id === null || v.department_id === l.department_id)
        )
      )
    }
    const unsupported = legacy.filter((l) => !transferable(l)).map(key)
    const expected = legacy.filter(transferable)
    const actual = () =>
      tx.query<Range & { inheritable: boolean }>(
        'SELECT permission,company_id,department_id,inheritable FROM admin_effective_grants WHERE account_id=$1 AND permission=ANY($2::text[])',
        [account, business]
      )
    const before = await actual()
    const extraScopes = (rows: typeof before) =>
      [
        ...difference(rows, expected),
        ...rows
          .filter(
            (r) =>
              r.inheritable &&
              r.department_id !== null &&
              !expected.some(
                (w) =>
                  w.permission === r.permission &&
                  w.company_id === r.company_id &&
                  w.department_id === null
              )
          )
          .map((r) => key(r) + '/含下層')
      ].sort()
    const missing = difference(expected, before),
      extra = extraScopes(before)
    const previouslyChanged = expected
      .filter((l) => l.imported && missing.includes(key(l)))
      .map(key)
    if (apply && (unsupported.length || previouslyChanged.length || extra.length))
      throw Error('授權已有差異或無法對照，請先執行預覽核對')
    let added = 0
    if (apply) {
      for (const l of expected) {
        if (l.imported) continue
        if (!missing.includes(key(l))) {
          await tx.query('INSERT INTO legacy_admin_grant_imports VALUES($1,$2,NULL)', [
            l.id,
            account
          ])
          continue
        }
        const [g] = await tx.query<{ id: number }>(
          `INSERT INTO permission_groups(code,name,created_for_company_id)
          VALUES($1,$2,$3) RETURNING id`,
          ['LEGACY-' + randomUUID(), '既有授權 · ' + l.permission, l.company_id]
        )
        await tx.query('INSERT INTO group_permissions VALUES($1,$2)', [g!.id, l.permission])
        const [a] = await tx.query<{ id: number }>(
          `INSERT INTO admin_group_assignments(account_id,company_id,group_id,company_wide)
          VALUES($1,$2,$3,$4) RETURNING id`,
          [account, l.company_id, g!.id, l.department_id === null]
        )
        if (l.department_id !== null)
          await tx.query(
            'INSERT INTO admin_assignment_departments(assignment_id,company_id,department_id) VALUES($1,$2,$3)',
            [a!.id, l.company_id, l.department_id]
          )
        await tx.query('INSERT INTO legacy_admin_grant_imports VALUES($1,$2,$3)', [
          l.id,
          account,
          a!.id
        ])
        await tx.query(
          `INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,after_summary)
          VALUES($1,'import','admin_group_assignment',$2,'移轉既有直接授權',$3::jsonb)`,
          [
            operator,
            String(a!.id),
            JSON.stringify({
              accountId: account,
              groupId: g!.id,
              legacyGrantId: l.id,
              scope: key(l)
            })
          ]
        )
        added++
      }
    }
    const after = apply ? await actual() : before
    const afterMissing = difference(expected, after),
      afterExtra = extraScopes(after)
    if (apply && (afterMissing.length || afterExtra.length))
      throw Error('移轉前後範圍有差異，已取消本次寫入')
    return {
      mode: apply ? 'apply' : 'preview',
      missing,
      extra,
      unsupported,
      previouslyChanged,
      added,
      afterMissing,
      afterExtra
    }
  })
}
