import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from './db.js'
import { grants, idSchema, type ResolveActor } from './finance-scope.js'
import { denied } from './settlement.js'
import { principal } from './security.js'
import { sendError } from './errors.js'

export function registerDashboard(app: FastifyInstance, db: Database, identify?: ResolveActor) {
  if (identify)
    app.get('/dashboard/options', async (req) => {
      const where =
        "g.account_id=$1 AND g.permission IN ('people.view','attendance.view','payroll.view')"
      const who = identify(req)
      if (!who || typeof who !== 'object') denied()
      const companies = await db.query(
        `SELECT c.id,c.name FROM companies c WHERE EXISTS
        (SELECT 1 FROM admin_effective_grants g WHERE ${where} AND g.company_id=c.id) ORDER BY c.name,c.id`,
        [who.id]
      )
      if (!companies.length) denied()
      const departments = await db.query(
        `SELECT d.id,d.name,d.company_id FROM departments d WHERE EXISTS
        (SELECT 1 FROM admin_effective_grants g WHERE ${where} AND g.company_id=d.company_id
         AND (g.department_id IS NULL OR g.department_id=d.id)) ORDER BY d.name,d.id`,
        [who.id]
      )
      return { companies, departments }
    })
  app.get(identify ? '/dashboard/:part' : '/api/v1/dashboard/:part', async (req, reply) => {
    try {
      if (!identify) principal(req)
      const { part } = z.object({ part: z.enum(['people', 'payroll', 'attendance']) }).parse(req.params)
      const { month, companyId, departmentId } = z
        .object({
          month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
          companyId: idSchema.optional(),
          departmentId: idSchema.optional()
        })
        .parse(req.query)
      let ids: string[] | null = null
      if (identify) {
        const permissions = await grants(
          db,
          identify(req),
          { people: 'people.view', payroll: 'payroll.view', attendance: 'attendance.view' }[part]
        )
        if (!permissions.length) denied()
        ids = (
          await db.query<{ id: string }>(
            `SELECT id FROM employees e WHERE
          ($2::int IS NULL OR e.company_id=$2) AND ($3::int IS NULL OR e.department_id=$3)
          AND EXISTS(SELECT 1 FROM jsonb_to_recordset($1::jsonb) g(company_id int,department_id int)
          WHERE g.company_id=e.company_id AND (g.department_id IS NULL OR g.department_id=e.department_id))`,
            [JSON.stringify(permissions), companyId ?? null, departmentId ?? null]
          )
        ).map((e) => e.id)
      }
      if (part === 'people') {
        const [row] = await db.query(
          `SELECT count(*) FILTER(WHERE status='active' AND hire_date<=(now() AT TIME ZONE 'Asia/Taipei')::date)::int AS active,
          count(*) FILTER(WHERE status='active' AND employment_stage='probation' AND hire_date<=(now() AT TIME ZONE 'Asia/Taipei')::date)::int AS probation FROM employees WHERE ($1::text[] IS NULL OR id=ANY($1))`,
          [ids]
        )
        const hires = await db.query(
          `SELECT hire_date::text AS date,count(*)::int AS count FROM employees
          WHERE ($2::text[] IS NULL OR id=ANY($2)) AND hire_date >= $1::date AND hire_date < $1::date + interval '1 month' GROUP BY hire_date ORDER BY hire_date`,
          [month + '-01', ids]
        )
        return { ...row, hires }
      }
      if (part === 'payroll') {
        const [row] = await db.query(
          `SELECT count(*)::int AS generated,count(settled)::int AS confirmed,
          coalesce(sum((settled->>'net')::numeric),0)::float8 AS net,
          coalesce(sum((settled->'sheet'->>'AO')::numeric),0)::float8 AS cost,
          count(*) FILTER(WHERE settled IS NOT NULL AND settled->'sheet'->>'AO' IS NULL)::int AS missing_cost
          FROM payroll_lines WHERE month=$1 AND ($2::text[] IS NULL OR employee_id=ANY($2))`,
          [month, ids]
        )
        return row
      }
      const days = await db.query(
        `SELECT work_date::text AS date, kind, count(*)::int AS count FROM (
        SELECT work_date, CASE WHEN status='pending' THEN 'leavePending' ELSE 'leave' END AS kind FROM attendance_leave_entries
          WHERE ($2::text[] IS NULL OR employee_id=ANY($2)) AND status IN ('approved','pending') AND work_date >= $1::date AND work_date < $1::date + interval '1 month'
        UNION ALL SELECT work_date, CASE WHEN status='pending' THEN 'shiftPending' ELSE 'shift' END FROM employee_schedule_days
          WHERE ($2::text[] IS NULL OR employee_id=ANY($2)) AND (status='published' OR (status='pending' AND kind='rest')) AND work_date >= $1::date AND work_date < $1::date + interval '1 month'
        ) items GROUP BY work_date,kind ORDER BY work_date,kind`,
        [month + '-01', ids]
      )
      return { days }
    } catch (e) {
      if (identify) throw e
      return sendError(reply, e)
    }
  })
}
