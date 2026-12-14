import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from './db.js'
import { grants, idSchema, paging, scoped, type ResolveActor } from './finance-scope.js'
import { denied, operator } from './settlement.js'

const buckets = z.enum(['review', 'post', 'pay', 'receive', 'bank'])
const query = paging.extend({
  companyId: idSchema.optional(),
  departmentId: idSchema.optional(),
  bucket: buckets.default('review'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional()
})
export function registerFinanceOverview(api: FastifyInstance, db: Database, identify: ResolveActor) {
  api.get('/finance-dashboard', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const q = query.parse(req.query)
    const permissions = ['expense.view', 'invoice.view', 'bank.view']
    const ranges = (
      await Promise.all(
        permissions.map(async (permission) =>
          (await grants(db, who, permission)).map((r) => ({ ...r, permission }))
        )
      )
    ).flat()
    if (!ranges.length) denied()
    const visible = `WITH rights AS (SELECT * FROM jsonb_to_recordset($1::jsonb) r(company_id int,department_id int,permission text)),
    visible AS (SELECT f.* FROM finance_dashboard_rows f WHERE EXISTS
      (SELECT 1 FROM rights r WHERE r.permission=f.permission AND r.company_id=f.company_id AND
        (r.department_id IS NULL OR (cardinality(f.departments)>0 AND NOT EXISTS
          (SELECT 1 FROM unnest(f.departments) d WHERE NOT EXISTS
            (SELECT 1 FROM rights a WHERE a.permission=f.permission AND a.company_id=f.company_id AND a.department_id=d)))))
      AND ($2::int IS NULL OR f.company_id=$2) AND ($3::int IS NULL OR $3=ANY(f.departments)))`
    const args = [JSON.stringify(ranges), q.companyId ?? null, q.departmentId ?? null]
    const totals = await db.query(
      visible +
        ' SELECT bucket,currency,count(*)::int AS count,sum(amount)::text AS amount FROM visible GROUP BY bucket,currency ORDER BY bucket,currency',
      args
    )
    const items = await db.query(
      visible +
        ' SELECT id,title,currency,amount::text FROM visible WHERE bucket=$4 AND ($5::text IS NULL OR currency=$5) ORDER BY id DESC LIMIT $6 OFFSET $7',
      [...args, q.bucket, q.currency ?? null, q.pageSize, (q.page - 1) * q.pageSize]
    )
    const companies = await db.query(
      'SELECT id,name FROM companies WHERE id=ANY($1::int[]) ORDER BY name',
      [[...new Set(ranges.map((r) => r.company_id))]]
    )
    const departments = await db.query(
      'SELECT d.id,d.name,d.company_id FROM departments d WHERE EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) r(company_id int,department_id int) WHERE r.company_id=d.company_id AND (r.department_id IS NULL OR r.department_id=d.id)) ORDER BY d.name',
      [args[0]]
    )
    return { totals, items, companies, departments }
  })
}
