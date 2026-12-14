import type { FastifyRequest } from 'fastify'
import type { Database } from './db.js'
import { ApiError } from './errors.js'

export const permissions = [
  'master.view', 'master.manage', 'expense.allocate', 'expense.view', 'expense.return', 'expense.approve',
  'people.view',
  'attendance.view',
  'attendance.review',
  'schedule.publish',
  'attachments.read',
  'payroll.view',
  'payroll.calculate',
  'payroll.confirm',
  'payroll.export',
  'payroll.receipt',
  'payroll.publish'
] as const
export type Permission = (typeof permissions)[number]
type Session = {
  name: string
  leader: boolean
  team: string[]
  scopes: Partial<Record<Permission, string[]>>
}
export type Principal = { actor: string; role: 'employee' | 'dev-admin' | 'admin'; adminId?:number; session?: Session }
const sessions = new WeakMap<FastifyRequest, Principal>()
export const sessionPrincipal = (req: FastifyRequest) => sessions.get(req)
export async function bindAdminPayroll(req:FastifyRequest,db:Database,id:number){
  const rows=await db.query<{permission:Permission;id:string|null}>(`SELECT DISTINCT g.permission,e.id FROM admin_effective_grants g LEFT JOIN employees e ON e.company_id=g.company_id AND (g.department_id IS NULL OR g.department_id=e.department_id) WHERE g.account_id=$1 AND g.permission LIKE 'payroll.%'`,[id])
  const scopes:Session['scopes']={}
  for (const row of rows) {
    const staff = (scopes[row.permission] ??= [])
    if (row.id !== null) staff.push(row.id)
  }
  sessions.set(req,{role:'admin',actor:'admin:'+id,adminId:id,session:{name:'管理後台',leader:false,team:[],scopes}})
  await authorizeRoute(req,db)
}
export function bindSession(
  req: FastifyRequest,
  person: { id: string; name: string; leader: boolean },
  grants: { permission: Permission; id: string }[],
  team: string[]
) {
  const scopes: Session['scopes'] = {}
  for (const grant of grants) (scopes[grant.permission] ??= []).push(grant.id)
  sessions.set(req, {
    actor: person.id,
    role: 'employee',
    session: { name: person.name, leader: person.leader, team, scopes }
  })
}
export function scope(req: FastifyRequest, permission: Permission): string[] | null {
  const s = sessions.get(req)?.session
  if (!s) return null
  const ids = s.scopes[permission] ?? []
  const view = permission.startsWith('payroll.')
    ? 'payroll.view'
    : ['attendance.review', 'schedule.publish'].includes(permission)
      ? 'attendance.view'
      : permission
  if (view === permission) return ids
  const readable = new Set(s.scopes[view] ?? [])
  return ids.filter((id) => readable.has(id))
}
export function attendanceReaders(req: FastifyRequest) {
  const p = sessions.get(req)
  if (!p?.session) return null
  return [...new Set([p.actor, ...p.session.team, ...scope(req, 'attendance.view')!])]
}
function denied(): never {
  throw new ApiError(403, '此操作或資料不在授權範圍內')
}
export async function authorizeRoute(req: FastifyRequest, db: Database) {
  const p = sessions.get(req)!
  const own = p.actor,
    readers = attendanceReaders(req)!
  const path = req.routeOptions.url!.slice((p.role==='admin'?'/api/v1/admin/':'/api/v1/').length)
  const method = req.method
  const q = req.query as Record<string, unknown>,
    params = req.params as Record<string, string>
  const body = (req.body ?? {}) as Record<string, unknown>
  const read = method === 'GET'
  // CRM endpoints enforce document ownership and department grants against the saved document.
  if (req.routeOptions.config.crmScoped) return
  function requireScope(permission: Permission, ids?: unknown[]) {
    const allowed = scope(req, permission)!
    if (!allowed.length || ids?.some((id) => typeof id !== 'string' || !allowed.includes(id)))
      denied()
  }
  const selected = () => (Array.isArray(body.rows) ? body.rows.map((r) => r?.id) : [undefined])
  if (path.startsWith('employee-portal/')) return // The portal resolves all data from the authenticated employee.
  if (path === 'session' || path === 'session/logout' || path === 'attendance/self') return
  if (['session/team', 'session/schedule-candidates'].includes(path) && read) return
  if (
    path === 'attendance/policy' &&
    read &&
    (q.employeeId === own || scope(req, 'attendance.view')?.includes(String(q.employeeId)))
  )
    return
  if (
    (path === 'attendance/punches' ||
      path === 'attendance/work-logs' ||
      path === 'attendance/requests') &&
    !read &&
    body.employeeId === own
  )
    return
  if (
    read &&
    ['attendance/work-logs', 'attendance/record-day', 'attendance/punches'].includes(path)
  ) {
    if (q.employeeId !== undefined && !readers.includes(String(q.employeeId))) denied()
    return // Collection handlers apply the same IDs in SQL.
  }
  if (read && path === 'attendance/requests') {
    if (q.employeeId !== undefined && q.employeeId !== own)
      requireScope('attendance.view', [q.employeeId])
    return
  }
  if (path === 'attendance/requests/:id/review' || path === 'attendance/requests/:id/proof') {
    const [e] = await db.query<{ id: string }>(
      'SELECT employee_id AS id FROM attendance_leave_entries WHERE id=$1',
      [params.id]
    )
    if (!e) denied()
    if (e.id === own && read) return
    if (e.id === own && body.status === 'withdrawn' && (await db.query("SELECT 1 FROM attendance_leave_entries WHERE id=$1 AND status='pending'",[params.id])).length) return
    requireScope(read ? 'attachments.read' : 'attendance.review', [e.id])
    if (read) requireScope('attendance.view', [e.id])
    return
  }
  if (read && path === 'attendance/work-log-files/:id') {
    const [e] = await db.query<{ id: string }>(
      'SELECT employee_id AS id FROM work_log_files WHERE id=$1',
      [params.id]
    )
    if (!e || !readers.includes(e.id)) denied()
    if (e.id !== own) requireScope('attachments.read', [e.id])
    return
  }
  if (path === 'attendance/schedule-days' && read) {
    requireScope('attendance.view')
    return
  }
  if (path === 'attendance/schedule-days' && !read) {
    if (body.kind === 'rest' && body.employeeId === own) return
    requireScope('schedule.publish', [body.employeeId])
    return
  }
  if (path === 'attendance/schedule-days/decision') {
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 2000) denied()
    const rows = await db.query<{ id: string }>(
      'SELECT employee_id AS id FROM employee_schedule_days WHERE id=ANY($1::int[])',
      [body.ids]
    )
    if (rows.length !== new Set(body.ids).size) denied()
    requireScope(
      body.action === 'approve' || body.action === 'reject'
        ? 'attendance.review'
        : 'schedule.publish',
      rows.map((r) => r.id)
    )
    return
  }
  if (read && path === 'employees') {
    requireScope('people.view')
    return
  }
  if (read && path === 'employees/:id') {
    if (params.id !== own) requireScope('people.view', [params.id])
    return
  }
  if (
    read &&
    (path === 'employees/:id/attachments' || path === 'employees/:id/attachments/:fileId')
  ) {
    if (params.id !== own) {
      requireScope('people.view', [params.id])
      requireScope('attachments.read', [params.id])
    }
    return
  }
  if (read && path === 'payroll/employees/:id/slips') {
    if (p.role==='admin'||params.id !== own) requireScope('payroll.view', [params.id])
    return
  }
  if (path.startsWith('payroll/')) {
    const resource = path.slice('payroll/'.length)
    if (read && ['month', 'layout', 'publication', 'batches'].includes(resource)) {
      if (p.role === 'admin' && p.session?.scopes['payroll.view'] !== undefined) return
      requireScope('payroll.view')
      return
    }
    if (read && resource === 'revisions') {
      requireScope('payroll.view', [q.id])
      return
    }
    if (read && resource === 'file/:id') {
      const members = await db.query<{ id: string }>(
        'SELECT employee_id AS id FROM payroll_transfers WHERE batch_id=$1',
        [params.id]
      )
      if (!members.length) denied()
      requireScope(
        'payroll.export',
        members.map((r) => r.id)
      )
      return
    }
    if (!read) {
      if (resource === 'run') {
        requireScope('payroll.calculate')
        return
      }
      if (['preview', 'recalculate', 'corrections', 'reopen'].includes(resource)) {
        requireScope(
          resource === 'reopen' || resource === 'corrections'
            ? 'payroll.confirm'
            : 'payroll.calculate',
          [body.id]
        )
        return
      }
      if (resource === 'settle' || resource === 'export') {
        requireScope(resource === 'settle' ? 'payroll.confirm' : 'payroll.export', selected())
        return
      }
      if (resource === 'receipt' || resource === 'cash-receipt') {
        requireScope('payroll.receipt', [body.id])
        return
      }
      if (resource === 'publication') {
        // This setting affects every company, including companies without staff.
        const uncovered = await db.query(
          `SELECT 1 FROM companies c WHERE NOT EXISTS (
          SELECT 1 FROM ${p.role==='admin'?'admin_effective_grants g WHERE g.account_id':'employee_access_grants g WHERE g.employee_id'}=$1 AND g.company_id=c.id
          AND g.department_id IS NULL AND g.permission='payroll.publish') LIMIT 1`,
          [p.role==='admin'?p.adminId:own]
        )
        requireScope('payroll.publish')
        if (uncovered.length) denied()
        return
      }
    }
  }
  denied()
}
