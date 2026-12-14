import type { FastifyInstance } from 'fastify'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import {
  covers,
  grants,
  idSchema,
  paging,
  scoped,
  type ResolveActor,
  type FinanceActor
} from './finance-scope.js'
import { command, conflict, denied, invalid, operator } from './settlement.js'
import { scan } from './expense-claims.js'
type Scope = { company_id: number; department_id: number | null }
const targets = z.object({
  companyId: idSchema,
  departmentId: idSchema.nullable(),
  teamId: idSchema.nullable()
})
const dateTime = z.iso.datetime({ offset: true })
const document = targets.extend({
  id: idSchema.optional(),
  previousId: idSchema.optional(),
  version: idSchema.optional(),
  kind: z.enum(['announcement', 'handbook']),
  title: z.string().trim().min(1).max(180),
  body: z.string().trim().min(1).max(20000),
  start: dateTime,
  end: dateTime.nullable(),
  ack: z.boolean(),
  attachment: z
    .object({ name: z.string().trim().min(1).max(150), data: z.string().max(7000000) })
    .optional()
})
export const officeAccess = `EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) r(company_id int,department_id int) WHERE r.company_id=x.company_id AND (r.department_id IS NULL OR r.department_id=x.department_id))`
export async function rights(tx: SqlExecutor, who: FinanceActor, key: string) {
  const r = await grants(tx, who, key)
  if (!r.length) denied()
  return r
}
export async function can(tx: SqlExecutor, who: FinanceActor, key: string, x: Scope) {
  if (!covers(await grants(tx, who, key), x.company_id, x.department_id)) denied()
}
export async function target(
  tx: SqlExecutor,
  who: FinanceActor,
  key: string,
  f: z.infer<typeof targets>
) {
  const x = { company_id: f.companyId, department_id: f.departmentId }
  await can(tx, who, key + '.view', x)
  await can(tx, who, key + '.manage', x)
  if (
    f.departmentId &&
    !(
      await tx.query('SELECT id FROM departments WHERE id=$1 AND company_id=$2', [
        f.departmentId,
        f.companyId
      ])
    ).length
  )
    invalid('部門與公司不一致')
  if (
    f.teamId &&
    !(
      await tx.query('SELECT id FROM teams WHERE id=$1 AND department_id=$2', [f.teamId, f.departmentId])
    ).length
  )
    invalid('組別與部門不一致')
  return x
}
export async function officeEvent(
  tx: SqlExecutor,
  scope: Scope,
  actor: string,
  module: string,
  action: string,
  id: unknown,
  summary: string
) {
  const [event] = await tx.query(
    'INSERT INTO office_events(company_id,department_id,actor,module,action,record_id,summary) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [scope.company_id, scope.department_id, actor, module, action, String(id), summary]
  )
  if (!['content', 'calendar'].includes(module) || (module === 'content' && action !== '發布')) return
  await tx.query(
    `INSERT INTO office_deliveries(event_id,employee_id) SELECT $1,e.id FROM employees e WHERE e.company_id=$2 AND e.status='active' AND ($3::int IS NULL OR e.department_id=$3)
 AND EXISTS(SELECT 1 FROM office_notice_rules r WHERE r.active AND r.event=$4 AND r.company_id=e.company_id AND (r.department_id IS NULL OR r.department_id=e.department_id))
 AND (($4='content' AND EXISTS(SELECT 1 FROM publication_targets t WHERE t.employee_id=e.id AND t.publication_id=$5))
 OR ($4='calendar' AND EXISTS(SELECT 1 FROM office_calendar c WHERE c.id=$5 AND (c.team_id IS NULL OR c.team_id=e.team_id)))) ON CONFLICT DO NOTHING`,
    [event!.id, scope.company_id, scope.department_id, module, id]
  )
}
export function registerContent(api: FastifyInstance, db: Database, identify: ResolveActor) {
  api.get('/office-options', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const { module } = z
      .object({ module: z.enum(['content', 'calendar', 'feedback', 'activity', 'notices']) })
      .parse(req.query)
    const r = await rights(db, who, module + '.view'),
      w = await grants(db, who, module + '.manage')
    const depts = await db.query<{ id: number; name: string; company_id: number }>(
      'SELECT x.id,x.name,x.company_id FROM (SELECT d.*,id AS department_id FROM departments d) x WHERE ' +
        officeAccess,
      [JSON.stringify(r)]
    )
    const companies = await db.query<{ id: number; name: string }>(
      'SELECT id,name FROM companies WHERE id=ANY($1::int[]) ORDER BY name',
      [r.map((g) => g.company_id)]
    )
    return {
      canExport: module === 'activity' && (await grants(db, who, 'activity.export')).length > 0,
      companies: companies.map((c) => ({ ...c, editable: covers(w, c.id, null) })),
      departments: depts.map((d) => ({ ...d, editable: covers(w, d.company_id, d.id) })),
      teams: await db.query(
        'SELECT id,name,department_id FROM teams WHERE department_id=ANY($1::int[]) ORDER BY name',
        [depts.map((d) => d.id)]
      )
    }
  })
  api.get('/office-documents', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const r = await rights(db, who, 'content.view')
    const q = paging.extend({ kind: z.enum(['announcement', 'handbook']) }).parse(req.query)
    const where = ' FROM employee_publications x WHERE ' + officeAccess + ' AND x.kind=$2'
    const args = [JSON.stringify(r), q.kind]
    const [n] = await db.query('SELECT count(*)::int AS total' + where, args)
    const items = await db.query(
      `SELECT id,title,body,company_id AS "companyId",department_id AS "departmentId",team_id AS "teamId",state,revision AS version,edition,published_at AS start,ends_at AS "end",requires_ack AS ack,attachment_name AS filename,
   (SELECT count(*)::int FROM publication_targets t WHERE t.publication_id=x.id) AS recipients,
   (SELECT count(*)::int FROM employee_publication_reads a WHERE a.publication_id=x.id AND acknowledged_at IS NOT NULL) AS acknowledged` +
        where +
        ' ORDER BY id DESC LIMIT $3 OFFSET $4',
      [...args, q.pageSize, (q.page - 1) * q.pageSize]
    )
    return { items, total: n!.total }
  })
  api.post('/office-documents', { ...scoped, bodyLimit: 7100000 }, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = document.parse(req.body)
    if (f.end && Date.parse(f.end) <= Date.parse(f.start)) invalid('截止時間必須晚於起始時間')
    return db.transaction(async (tx) => {
      const x = await target(tx, who, 'content', f)
      const [old] =
        f.id || f.previousId
          ? await tx.query<
              Scope & { id: number; state: string; kind: string; revision: number; edition: number }
            >(
              'SELECT id,company_id,department_id,state,kind,revision,edition FROM employee_publications WHERE id=$1 FOR UPDATE',
              [f.id ?? f.previousId]
            )
          : []
      if (f.id || f.previousId) {
        if (!old || old.kind !== f.kind) denied()
        await can(tx, who, 'content.manage', old)
        await can(tx, who, 'content.view', old)
      }
      // The attachment is already kept in the document. Only store its fingerprint in the retry log.
      const file = f.attachment ? Buffer.from(f.attachment.data, 'base64') : null
      if (
        file &&
        (file.length > 5242880 ||
          file.subarray(0, 5).toString() !== '%PDF-' ||
          file.toString('base64') !== f.attachment!.data)
      )
        invalid('守則附件須為 5 MB 以內 PDF')
      return command(
        tx,
        req,
        actor,
        {
          ...f,
          attachment: f.attachment
            ? { name: f.attachment.name, hash: createHash('sha256').update(file!).digest('hex') }
            : null
        },
        async () => {
          if (f.id && (old!.revision !== f.version || old!.state !== 'draft'))
            conflict('請更新草稿或建立新版')
          if (
            f.previousId &&
            (f.id ||
              old!.state === 'draft' ||
              x.company_id !== old!.company_id ||
              x.department_id !== old!.department_id)
          )
            invalid('版本沿用原發布範圍')
          if (file) await scan(file)
          const args = [
            f.companyId,
            f.departmentId,
            f.teamId,
            f.title,
            f.body,
            f.start,
            f.end,
            f.ack,
            f.attachment?.name ?? null,
            file
          ]
          const [row] = f.id
            ? await tx.query(
                'UPDATE employee_publications SET company_id=$1,department_id=$2,team_id=$3,title=$4,body=$5,published_at=$6,ends_at=$7,requires_ack=$8,attachment_name=coalesce($9,attachment_name),attachment=coalesce($10,attachment),revision=revision+1 WHERE id=$11 RETURNING id,revision',
                [...args, f.id]
              )
            : await tx.query(
                `INSERT INTO employee_publications(company_id,department_id,team_id,title,body,published_at,ends_at,requires_ack,attachment_name,attachment,kind,state,previous_id,edition,use_targets)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9,(SELECT attachment_name FROM employee_publications WHERE id=$12)),coalesce($10,(SELECT attachment FROM employee_publications WHERE id=$12)),$11,'draft',$12,$13,true) RETURNING id,revision`,
                [...args, f.kind, f.previousId ?? null, (old?.edition ?? 0) + 1]
              )
          await officeEvent(tx, x, actor, 'content', '草稿', row!.id, f.title)
          return row!
        }
      )
    })
  })
  api.post('/office-documents/:id/state', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      id = idSchema.parse((req.params as { id: string }).id),
      f = z.object({ version: idSchema, state: z.enum(['published', 'withdrawn']) }).parse(req.body)
    return db.transaction(async (tx) => {
      const [p] = await tx.query<
        Scope & {
          title: string
          team_id: number | null
          revision: number
          state: string
          previous_id: number | null
          start: string
        }
      >(
        "SELECT company_id,department_id,team_id,title,revision,state,previous_id,published_at AS start FROM employee_publications WHERE id=$1 AND kind IN ('announcement','handbook') FOR UPDATE",
        [id]
      )
      if (!p) denied()
      await can(tx, who, 'content.view', p)
      await can(tx, who, 'content.manage', p)
      return command(tx, req, actor, f, async () => {
        if (p.revision !== f.version || p.state !== (f.state === 'published' ? 'draft' : 'published'))
          conflict('發布狀態或版本已變更')
        if (f.state === 'published') {
          await tx.query(
            "INSERT INTO publication_targets SELECT $1,id FROM employees WHERE company_id=$2 AND ($3::int IS NULL OR department_id=$3) AND ($4::int IS NULL OR team_id=$4) AND status='active'",
            [id, p.company_id, p.department_id, p.team_id]
          )
          if (p.previous_id)
            await tx.query(
              'UPDATE employee_publications SET ends_at=least(ends_at,$2::timestamptz),revision=revision+1 WHERE id=$1',
              [p.previous_id, p.start]
            )
        }
        await tx.query('UPDATE employee_publications SET state=$2,revision=revision+1 WHERE id=$1', [
          id,
          f.state
        ])
        await officeEvent(
          tx,
          p,
          actor,
          'content',
          f.state === 'published' ? '發布' : '下架',
          id,
          p.title
        )
        return { ok: true }
      })
    })
  })
  api.get('/office-documents/:id/attachment', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const r = await rights(db, who, 'content.view')
    const [doc] = await db.query(
      "SELECT attachment_name AS name,encode(attachment,'base64') AS data FROM employee_publications x WHERE " +
        officeAccess +
        ' AND id=$2 AND attachment IS NOT NULL',
      [JSON.stringify(r), idSchema.parse((req.params as { id: string }).id)]
    )
    if (!doc) denied()
    return doc
  })
  api.get('/office-calendar', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const r = await rights(db, who, 'calendar.view'),
      q = paging.extend({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).parse(req.query)
    const where =
      ' FROM office_calendar x WHERE ' +
      officeAccess +
      " AND starts < (($2::date+interval '1 month') AT TIME ZONE 'Asia/Taipei') AND ends>=($2::date::timestamp AT TIME ZONE 'Asia/Taipei')"
    const args = [JSON.stringify(r), q.month + '-01']
    const [n] = await db.query('SELECT count(*)::int AS total' + where, args)
    return {
      items: await db.query(
        'SELECT id,company_id AS "companyId",department_id AS "departmentId",team_id AS "teamId",title,body,starts AS start,ends AS "end",cancelled,version' +
          where +
          ' ORDER BY starts,id LIMIT $3 OFFSET $4',
        [...args, q.pageSize, (q.page - 1) * q.pageSize]
      ),
      total: n!.total,
      holidays: await db.query(
        'SELECT key AS date,value AS name,source_url AS source FROM attendance_holiday_calendars,LATERAL jsonb_each_text(holidays) WHERE left(key,7)=$1 ORDER BY key',
        [q.month]
      )
    }
  })
  api.post('/office-calendar', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = targets
        .extend({
          id: idSchema.optional(),
          version: idSchema.optional(),
          cancelled: z.boolean(),
          title: z.string().trim().min(1).max(180),
          body: z.string().max(5000),
          start: dateTime,
          end: dateTime
        })
        .parse(req.body)
    if (Date.parse(f.end) < Date.parse(f.start)) invalid('結束時間早於開始時間')
    return db.transaction(async (tx) => {
      const x = await target(tx, who, 'calendar', f)
      const [old] = f.id
        ? await tx.query<Scope & { version: number }>(
            'SELECT company_id,department_id,version FROM office_calendar WHERE id=$1 FOR UPDATE',
            [f.id]
          )
        : []
      if (f.id) {
        if (!old) denied()
        await can(tx, who, 'calendar.view', old)
        await can(tx, who, 'calendar.manage', old)
      }
      return command(tx, req, actor, f, async () => {
        if (old && old.version !== f.version) conflict('行事曆活動已修改')
        const args = [
          f.companyId,
          f.departmentId,
          f.teamId,
          f.title,
          f.body,
          f.start,
          f.end,
          f.cancelled
        ]
        const [row] = old
          ? await tx.query(
              'UPDATE office_calendar SET company_id=$1,department_id=$2,team_id=$3,title=$4,body=$5,starts=$6,ends=$7,cancelled=$8,version=version+1 WHERE id=$9 RETURNING id',
              [...args, f.id]
            )
          : await tx.query(
              'INSERT INTO office_calendar(company_id,department_id,team_id,title,body,starts,ends,cancelled) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
              args
            )
        await officeEvent(
          tx,
          x,
          actor,
          'calendar',
          f.cancelled ? '取消活動' : '儲存活動',
          row!.id,
          f.title
        )
        return row!
      })
    })
  })
}
