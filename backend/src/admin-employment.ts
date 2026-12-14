import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from './db.js'
import { adminWrite } from './admin-contract.js'
import { scoped, may } from './admin-hr.js'
import { ApiError } from './errors.js'
import { createSchema, updateEmployment } from './employees.js'
import { taipeiDate } from './probation.js'
import { idSchema } from './finance-scope.js'

const schema = z.strictObject({
  employeeId: z.string().min(1).max(32),
  version: idSchema,
  kind: z.enum(['transfer', 'regular', 'leave', 'resume', 'departed']),
  effectiveFrom: z.iso.date(),
  reason: z.string().trim().min(1).max(500),
  target: z
    .strictObject({
      companyId: idSchema,
      departmentId: idSchema,
      employeeNo: createSchema.shape.id.optional(),
      teamId: idSchema.nullable(),
      positionId: idSchema.nullable(),
      supervisorId: z.string().nullable(),
      isDepartmentHead: z.boolean(),
      isTeamLeader: z.boolean(),
    })
    .optional(),
})
export function registerEmployment(api: FastifyInstance, db: Database) {
  for (const preview of [true, false])
    api.post('/hr/employment-changes' + (preview ? '/preview' : ''), async (req) => {
      const {
        employeeId: id,
        kind,
        effectiveFrom: date,
        target,
        reason,
        version,
      } = schema.parse(req.body)
      return adminWrite(db, req, async (tx, u) => {
        const [e] = await tx.query<{
          company_id: number
          department_id: number
          version: number
          status: string
          employment_stage: string
          employee_no: string
        }>(`SELECT e.* FROM employees e WHERE ${scoped('e')} AND e.id=$3 FOR UPDATE`, [
          u.id,
          'people.view',
          id,
        ])
        if (!e) throw new ApiError(404, '找不到員工')
        if (!may(u, 'people.transfer', e.company_id, e.department_id))
          throw new ApiError(403, '缺少任職異動權')
        if (version !== e.version) throw new ApiError(409, '主檔已變動，請重新整理')
        if (
          e.status === 'departed' ||
          (kind === 'resume' && e.status !== 'on_leave') ||
          (['regular', 'leave'].includes(kind) && e.status !== 'active') ||
          (kind === 'regular' && e.employment_stage === 'regular')
        )
          throw new ApiError(409, '目前狀態無法執行此異動')
        if ((kind === 'transfer') !== !!target) throw new ApiError(422, '請確認調入資料')
        const cross = !!target && target.companyId !== e.company_id
        const moving = !!target && target.departmentId !== e.department_id
        let patch: Partial<z.infer<typeof createSchema>>
        if (target) {
          const { companyId, departmentId, employeeNo, ...assignment } = target
          if (!['people.view', 'people.transfer'].every((k) => may(u, k, companyId, departmentId)))
            throw new ApiError(403, '缺少調入部門權限')
          if ((cross && !employeeNo) || (!cross && employeeNo && employeeNo !== e.employee_no))
            throw new ApiError(422, '跨公司須填新工號，同公司沿用原工號')
          if (assignment.isTeamLeader && !assignment.teamId) throw new ApiError(422, '組長須選組別')
          if (
            assignment.supervisorId &&
            !(
              await tx.query(
                `SELECT 1 FROM employees m WHERE ${scoped('m')} AND m.id=$3 AND m.company_id=$4 AND m.status='active'`,
                [u.id, 'people.view', assignment.supervisorId, companyId]
              )
            ).length
          )
            throw new ApiError(422, '請選擇同公司可查看的在職主管')
          patch = { companyId, departmentId, ...assignment }
        } else
          patch =
            kind === 'regular'
              ? { employmentStage: 'regular' }
              : {
                  status: kind === 'resume' ? 'active' : kind === 'leave' ? 'on_leave' : 'departed',
                }
        const today = taipeiDate()
        const actor = { actor: 'admin:' + u.id, role: 'dev-admin' as const }
        const proposed = (await updateEmployment(
          tx,
          actor,
          id,
          patch,
          reason,
          date,
          true,
          today,
          target?.employeeNo,
          true
        )) as { prior: Record<string, unknown>; after: Record<string, unknown> }
        const keys = Object.keys(patch).filter((k) => proposed.prior[k] !== proposed.after[k])
        if (!keys.length) throw new ApiError(422, '請變更至少一項任職資料')
        const [conflict] = await tx.query(
          `SELECT 1 FROM pending_employment_changes WHERE employee_id=$1 AND error='' AND (patch ?| $3::text[] OR patch->>'status'='departed' OR $4)
    UNION ALL SELECT 1 FROM audit_events WHERE entity_type='employee' AND entity_id=$1 AND effective_date>=$2 AND action IN ('update','create','regularize')
    AND EXISTS(SELECT 1 FROM unnest($3::text[]) k WHERE before_summary->k IS DISTINCT FROM after_summary->k) LIMIT 1`,
          [id, date, keys, kind === 'departed']
        )
        if (conflict) throw new ApiError(409, '相同欄位已有預約或同日以後的異動，請先核對')
        const [pending] = await tx.query(
          `SELECT (SELECT count(*) FROM attendance_leave_entries WHERE employee_id=$1 AND status='pending')::int AS leaves,
    (SELECT count(*) FROM employee_punch_requests WHERE employee_id=$1 AND status='pending')::int AS punches,
    (SELECT count(*) FROM employee_schedule_days WHERE employee_id=$1 AND status='pending')::int AS schedules`,
          [id]
        )
        const impact = {
          ...pending,
          account: cross
            ? '通知總管理員，保留原授權、不新增權限'
            : moving
              ? '停用連結後台並撤銷指派'
              : {
                  leave: '員工僅查詢，停用連結後台',
                  departed: '停用員工及連結後台',
                  resume: '恢復員工功能，後台須另啟用',
                  regular: '帳號不變',
                }[kind as 'leave' | 'departed' | 'resume' | 'regular'],
          handover: moving
            ? '待審人事單移交，請款留原部門，停止原部門公告及待簽收'
            : '不移交待審單',
        }
        if (preview) return { ...proposed, impact }
        const scheduled = date > today
        await updateEmployment(tx, actor, id, patch, reason, date, true, today, target?.employeeNo)
        const [change] = await tx.query(
          scheduled
            ? 'SELECT id FROM pending_employment_changes WHERE employee_id=$1 ORDER BY id DESC LIMIT 1'
            : "SELECT id FROM audit_events WHERE entity_type='employee' AND entity_id=$1 ORDER BY id DESC LIMIT 1",
          [id]
        )
        return {
          ok: true,
          changeId: (scheduled ? 'f' : 'h') + change!.id,
          effectiveFrom: date,
          status: scheduled ? 'scheduled' : 'effective',
          impact,
        }
      })
    })
}
