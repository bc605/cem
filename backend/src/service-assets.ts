import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import type { Database } from './db.js'
import { covers, grants, idSchema, paging, scoped, type ResolveActor } from './finance-scope.js'
import { command, conflict, denied, invalid, operator } from './settlement.js'
const kind = z.enum(['domain', 'subscription'])
const text = z.string().trim().max(250)
const form = z.object({
  kind,
  departmentId: idSchema,
  name: text.min(1),
  provider: text.min(1),
  owner: text.min(1),
  due: z.iso.date(),
  remindDays: z.number().int().min(0).max(365),
  active: z.boolean(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  cost: z.string().regex(/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/),
  autoRenew: z.boolean(),
  cycle: text,
  identifier: text,
  url: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]),
  vault: text,
  customerId: idSchema.nullable(),
  projectId: idSchema.nullable()
})
const visibility = `EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) r(company_id int,department_id int)
 WHERE r.company_id=d.company_id AND (r.department_id IS NULL OR r.department_id=d.id))`
export async function scheduleRenewals(db: Database, date: string) {
  return db.transaction(async (tx) => {
    const rows = await tx.query<{
      id: number
      renewal_version: number
      owner_id: string
      company_id: number
      name: string
      due: string
    }>(
      `SELECT a.id,a.renewal_version,a.owner_id,d.company_id,a.name,a.due::text FROM service_assets a JOIN departments d ON d.id=a.department_id
   JOIN employees e ON e.id=a.owner_id AND e.company_id=d.company_id AND e.status='active'
   WHERE a.active AND a.due-a.remind_days<=$1::date AND NOT EXISTS(SELECT 1 FROM service_asset_notices n WHERE n.asset_id=a.id AND n.renewal_version=a.renewal_version AND n.recipient=a.owner_id) ORDER BY a.due,a.id LIMIT 200 FOR UPDATE OF a SKIP LOCKED`,
      [date]
    )
    for (const r of rows) {
      const [lock] = await tx.query(
        'INSERT INTO service_asset_notices(asset_id,renewal_version,recipient) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING asset_id',
        [r.id, r.renewal_version, r.owner_id]
      )
      if (!lock) continue
      const [p] = await tx.query(
        "INSERT INTO employee_publications(company_id,recipient,kind,title,body) VALUES($1,$2,'message',$3,$4) RETURNING id",
        [r.company_id, r.owner_id, '續約提醒 · ' + r.name, '到期日 ' + r.due]
      )
      await tx.query(
        'UPDATE service_asset_notices SET notice_id=$4 WHERE asset_id=$1 AND renewal_version=$2 AND recipient=$3',
        [r.id, r.renewal_version, r.owner_id, p!.id]
      )
    }
    return rows.length
  })
}
export function registerServiceAssets(api: FastifyInstance, db: Database, identify: ResolveActor) {
  api.get('/service-assets', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const q = paging
      .extend({
        kind: kind.optional(),
        reminders: z.enum(['1']).optional(),
        owner: text.optional(),
        until: z.iso.date().optional(),
        active: z.enum(['true', 'false']).optional(),
        search: text.default('')
      })
      .parse(req.query)
    const ranges = await grants(db, who, 'assets.view')
    if (!ranges.length) denied()
    const where =
      ' FROM service_assets a JOIN departments d ON d.id=a.department_id JOIN employees e ON e.id=a.owner_id WHERE ' +
      visibility +
      ' AND ($2::text IS NULL OR a.kind=$2) AND ($3::text IS NULL OR a.owner_id=$3) AND ($4::date IS NULL OR a.due<=$4) AND ($5::boolean IS NULL OR a.active=$5) AND (a.name ILIKE $6 OR a.provider ILIKE $6)'
    const dueOnly = q.reminders
      ? " AND a.active AND a.due-a.remind_days<=(now() AT TIME ZONE 'Asia/Taipei')::date"
      : ''
    const args = [
      JSON.stringify(ranges),
      q.kind ?? null,
      q.owner ?? null,
      q.until ?? null,
      q.active === undefined ? null : q.active === 'true',
      '%' + q.search + '%'
    ]
    const [n] = await db.query('SELECT count(*)::int AS total' + where + dueOnly, args)
    const items = await db.query(
      'SELECT a.id,a.kind,a.name,a.provider,a.owner_id AS owner,a.active,a.version,a.due::text,a.remind_days AS "remindDays",d.id AS "departmentId",d.name AS department,e.name AS "ownerName",a.content' +
        where +
        dueOnly +
        ' ORDER BY a.due,a.id LIMIT $7 OFFSET $8',
      [...args, q.pageSize, (q.page - 1) * q.pageSize]
    )
    const edit = await grants(db, who, 'assets.manage')
    const depts = await db.query<{ id: number; company_id: number; name: string }>(
      'SELECT d.id,d.name,d.company_id FROM departments d WHERE ' + visibility + ' ORDER BY name',
      [args[0]]
    )
    const ids = depts.map((d) => d.id),
      full = ranges.filter((r) => r.department_id === null).map((r) => r.company_id)
    return {
      items,
      total: n!.total,
      departments: depts.map((d) => ({ ...d, editable: covers(edit, d.company_id, d.id) })),
      owners: await db.query(
        "SELECT id,name,department_id FROM employees WHERE department_id=ANY($1::int[]) AND status='active' ORDER BY name",
        [ids]
      ),
      projects: await db.query(
        'SELECT id,name,department_id FROM crm_projects WHERE active AND department_id=ANY($1::int[]) ORDER BY name',
        [ids]
      ),
      customers: await db.query(
        'SELECT id,name,company_id FROM crm_customers WHERE active AND company_id=ANY($1::int[]) ORDER BY name',
        [full]
      )
    }
  })
  api.get('/service-assets/:id/history', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const ranges = await grants(db, who, 'assets.view'),
      id = idSchema.parse((req.params as { id: string }).id)
    if (
      !(
        await db.query(
          'SELECT a.id FROM service_assets a JOIN departments d ON d.id=a.department_id WHERE ' +
            visibility +
            ' AND a.id=$2',
          [JSON.stringify(ranges), id]
        )
      ).length
    )
      denied()
    return {
      items: await db.query(
        "SELECT h.version,h.actor,h.at::text,h.action,h.snapshot FROM service_asset_history h JOIN departments d ON d.id=(h.snapshot->>'departmentId')::int WHERE " +
          visibility +
          ' AND h.asset_id=$2 ORDER BY h.version DESC',
        [JSON.stringify(ranges), id]
      )
    }
  })
  api.post('/service-assets', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = form
        .extend({
          id: idSchema.optional(),
          version: idSchema.optional(),
          renew: z.boolean().default(false)
        })
        .parse(req.body)
    return db.transaction(async (tx) => {
      const rights = await grants(tx, who, 'assets.manage'),
        view = await grants(tx, who, 'assets.view')
      const [d] = await tx.query<{ company_id: number }>(
        'SELECT company_id FROM departments WHERE id=$1',
        [f.departmentId]
      )
      if (!d || ![rights, view].every((r) => covers(r, d.company_id, f.departmentId))) denied()
      const [old] = f.id
        ? await tx.query<{
            department_id: number
            company_id: number
            version: number
            kind: string
            due: string
          }>(
            'SELECT a.department_id,d.company_id,a.version,a.kind,a.due::text FROM service_assets a JOIN departments d ON d.id=a.department_id WHERE a.id=$1 FOR UPDATE OF a',
            [f.id]
          )
        : []
      if (f.id && (!old || ![rights, view].every((r) => covers(r, old.company_id, old.department_id))))
        denied()
      return command(tx, req, actor, f, async () => {
        if (old && (old.version !== f.version || old.kind !== f.kind)) conflict('資料已變更')
        if (f.renew && (!old || f.due <= old.due)) invalid('新到期日必須晚於原到期日')
        if (
          !(
            await tx.query(
              "SELECT id FROM employees WHERE id=$1 AND department_id=$2 AND status='active'",
              [f.owner, f.departmentId]
            )
          ).length
        )
          invalid('請選擇該部門的在職負責人')
        if (
          f.projectId &&
          !(
            await tx.query('SELECT id FROM crm_projects WHERE id=$1 AND department_id=$2 AND active', [
              f.projectId,
              f.departmentId
            ])
          ).length
        )
          invalid('專案不在所選部門')
        if (
          f.customerId &&
          (!covers(view, d.company_id, null) ||
            !(
              await tx.query('SELECT id FROM crm_customers WHERE id=$1 AND company_id=$2 AND active', [
                f.customerId,
                d.company_id
              ])
            ).length)
        )
          denied()
        const content = {
          currency: f.currency,
          cost: f.cost,
          cycle: f.cycle,
          autoRenew: f.autoRenew,
          identifier: f.identifier,
          url: f.url,
          vault: f.vault,
          customerId: f.customerId,
          projectId: f.projectId
        }
        const args = [
          f.kind,
          f.departmentId,
          f.name,
          f.provider,
          f.owner,
          f.due,
          f.remindDays,
          f.active,
          JSON.stringify(content)
        ]
        const [r] = old
          ? await tx.query(
              'UPDATE service_assets SET kind=$1,department_id=$2,name=$3,provider=$4,owner_id=$5,due=$6,remind_days=$7,active=$8,content=$9,version=version+1,renewal_version=renewal_version+CASE WHEN due<>$6 THEN 1 ELSE 0 END WHERE id=$10 RETURNING id,version',
              [...args, f.id]
            )
          : await tx.query(
              'INSERT INTO service_assets(kind,department_id,name,provider,owner_id,due,remind_days,active,content) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,version',
              args
            )
        await tx.query(
          'INSERT INTO service_asset_history(asset_id,version,actor,action,snapshot) VALUES($1,$2,$3,$4,$5)',
          [r!.id, r!.version, actor, f.renew ? '登記續約' : old ? '修改' : '建立', JSON.stringify(f)]
        )
        return r!
      })
    })
  })
}
