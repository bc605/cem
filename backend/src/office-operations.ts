import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import type { Database } from './db.js'
import { grants, idSchema, paging, scoped, type ResolveActor } from './finance-scope.js'
import { command, conflict, denied, operator } from './settlement.js'
import { can, rights, target, officeAccess, officeEvent } from './system-content.js'
export async function deliverOfficeNotices(db: Database) {
  const pending = await db.query<{ event_id: number; employee_id: string }>(
    'SELECT event_id,employee_id FROM office_deliveries WHERE notice_id IS NULL AND next_attempt<=now() ORDER BY next_attempt LIMIT 200'
  )
  for (const item of pending) {
    const ids = [item.event_id, item.employee_id]
    try {
      await db.transaction(async (tx) => {
        const [r] = await tx.query<{
          company_id: number
          summary: string
          action: string
          module: string
          record_id: string
        }>(
          `SELECT v.company_id,v.summary,v.action,v.module,v.record_id FROM office_deliveries n JOIN office_events v ON v.id=n.event_id JOIN employees e ON e.id=n.employee_id AND e.status='active' AND e.company_id=v.company_id
   WHERE n.event_id=$1 AND n.employee_id=$2 AND n.notice_id IS NULL AND n.next_attempt<=now() AND (v.department_id IS NULL OR e.department_id=v.department_id)
   AND EXISTS(SELECT 1 FROM office_notice_rules rule WHERE rule.active AND rule.event=v.module AND rule.company_id=e.company_id AND (rule.department_id IS NULL OR rule.department_id=e.department_id))
   AND ((v.module='content' AND EXISTS(SELECT 1 FROM employee_publications p WHERE p.id=v.record_id::int AND p.state='published' AND p.published_at<=now() AND (p.ends_at IS NULL OR p.ends_at>now()) AND (p.team_id IS NULL OR p.team_id=e.team_id))) OR (v.module='calendar' AND EXISTS(SELECT 1 FROM office_calendar c WHERE c.id=v.record_id::int AND (c.team_id IS NULL OR c.team_id=e.team_id))))
   FOR UPDATE OF n SKIP LOCKED`,
          ids
        )
        if (!r) {
          await tx.query(
            "UPDATE office_deliveries SET next_attempt=now()+interval '1 hour' WHERE event_id=$1 AND employee_id=$2 AND notice_id IS NULL",
            ids
          )
          return
        }
        const [p] = await tx.query(
          "INSERT INTO employee_publications(company_id,recipient,kind,title,body) VALUES($1,$2,'message',$3,$4) RETURNING id",
          [r.company_id, item.employee_id, r.action, r.summary]
        )
        await tx.query(
          'UPDATE office_deliveries SET notice_id=$3,last_error=NULL,attempts=attempts+1 WHERE event_id=$1 AND employee_id=$2',
          [...ids, p!.id]
        )
      })
    } catch {
      await db.query(
        "UPDATE office_deliveries SET attempts=attempts+1,last_error='發送失敗',next_attempt=now()+interval '5 minutes' WHERE event_id=$1 AND employee_id=$2 AND notice_id IS NULL",
        ids
      )
    }
  }
}
export function registerOfficeOperations(api: FastifyInstance, db: Database, identify: ResolveActor) {
  api.get('/office-feedback', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const r = await rights(db, who, 'feedback.view'),
      q = paging.parse(req.query)
    const where =
        ' FROM employee_feedback f JOIN employees x ON x.id=f.employee_id WHERE ' + officeAccess,
      args = [JSON.stringify(r)]
    const [n] = await db.query('SELECT count(*)::int AS total' + where, args)
    return {
      items: await db.query(
        "SELECT f.id,f.body,f.status,f.revision AS version,f.created_at AS date,x.name,x.company_id,x.department_id,(SELECT coalesce(jsonb_agg(jsonb_build_object('action',h.action,'body',h.body,'actor',h.actor,'at',h.at) ORDER BY h.version),'[]') FROM feedback_actions h WHERE h.feedback_id=f.id) AS history" +
          where +
          ' ORDER BY f.id DESC LIMIT $2 OFFSET $3',
        [...args, q.pageSize, (q.page - 1) * q.pageSize]
      ),
      total: n!.total
    }
  })
  api.post('/office-feedback', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = z
        .object({
          id: idSchema,
          version: idSchema,
          status: z.enum(['handling', 'closed']),
          body: z.string().trim().min(1).max(2000)
        })
        .parse(req.body)
    return db.transaction(async (tx) => {
      const [x] = await tx.query<{
        revision: number
        status: string
        company_id: number
        department_id: number
        employee_id: string
      }>(
        'SELECT f.revision,f.status,e.company_id,e.department_id,e.id AS employee_id FROM employee_feedback f JOIN employees e ON e.id=f.employee_id WHERE f.id=$1 FOR UPDATE OF f',
        [f.id]
      )
      if (!x) denied()
      await can(tx, who, 'feedback.view', x)
      await can(tx, who, 'feedback.manage', x)
      return command(tx, req, actor, f, async () => {
        if (f.version !== x.revision || x.status === 'closed') conflict('意見狀態已變更')
        await tx.query('UPDATE employee_feedback SET status=$2,revision=revision+1 WHERE id=$1', [
          f.id,
          f.status
        ])
        await tx.query(
          'INSERT INTO feedback_actions(feedback_id,version,action,actor,body) VALUES($1,$2,$3,$4,$5)',
          [f.id, f.version + 1, f.status, actor, f.body]
        )
        await tx.query(
          "INSERT INTO employee_publications(company_id,recipient,kind,title,body) VALUES($1,$2,'message','意見箱回覆',$3)",
          [x.company_id, x.employee_id, f.body]
        )
        await officeEvent(tx, x, actor, 'feedback', f.status, f.id, '意見案件 #' + f.id)
        return { ok: true }
      })
    })
  })
  api.get('/office-notices', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const r = await rights(db, who, 'notices.view'),
      args = [JSON.stringify(r)]
    return {
      items: await db.query(
        'SELECT id,company_id,department_id,event,active,version FROM office_notice_rules x WHERE ' +
          officeAccess +
          ' ORDER BY id DESC',
        args
      ),
      delivery: await db.query(
        'SELECT x.id,x.action,x.at,count(*) FILTER(WHERE n.notice_id IS NOT NULL)::int AS sent,count(*) FILTER(WHERE n.notice_id IS NULL AND n.last_error IS NULL)::int AS pending,count(*) FILTER(WHERE n.last_error IS NOT NULL)::int AS failed FROM office_events x JOIN office_deliveries n ON n.event_id=x.id WHERE ' +
          officeAccess +
          ' GROUP BY x.id ORDER BY x.id DESC',
        args
      )
    }
  })
  api.post('/office-notices', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = z
        .object({
          companyId: idSchema,
          departmentId: idSchema.nullable(),
          version: z.number().int().nonnegative(),
          event: z.enum(['content', 'calendar']),
          active: z.boolean()
        })
        .parse(req.body)
    return db.transaction(async (tx) => {
      const x = await target(tx, who, 'notices', { ...f, teamId: null })
      return command(tx, req, actor, f, async () => {
        const [row] = await tx.query(
          `INSERT INTO office_notice_rules(company_id,department_id,event,active)
     SELECT $1,$2,$3,$4 WHERE $5::int=0 OR EXISTS(SELECT 1 FROM office_notice_rules WHERE company_id=$1 AND department_id IS NOT DISTINCT FROM $2 AND event=$3 AND version=$5)
     ON CONFLICT(company_id,(coalesce(department_id,0)),event) DO UPDATE SET active=excluded.active,version=office_notice_rules.version+1 WHERE office_notice_rules.version=$5 RETURNING id`,
          [f.companyId, f.departmentId, f.event, f.active, f.version]
        )
        if (!row) conflict('通知設定已變更')
        await officeEvent(tx, x, actor, 'notices', f.active ? '啟用' : '停用', row.id, f.event)
        return row
      })
    })
  })
  api.get('/office-activity', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const q = paging
      .extend({
        companyId: idSchema.optional(),
        module: z.string().max(80).optional(),
        actor: z.string().max(120).optional(),
        action: z.string().max(120).optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
        export: z.enum(['1']).optional()
      })
      .parse(req.query)
    const r = await rights(db, who, 'activity.view'),
      exportRights = q.export ? await rights(db, who, 'activity.export') : r
    const args = [
      JSON.stringify(r),
      JSON.stringify(exportRights),
      q.companyId ?? null,
      q.module ?? null,
      q.actor ?? null,
      q.action ?? null,
      q.from ?? null,
      q.to ?? null
    ]
    const where =
      ' FROM office_activity x WHERE ' +
      officeAccess +
      ' AND ' +
      officeAccess.replace('$1', '$2') +
      " AND ($3::int IS NULL OR x.company_id=$3) AND ($4::text IS NULL OR x.module=$4) AND ($5::text IS NULL OR x.actor=$5) AND ($6::text IS NULL OR x.action=$6) AND ($7::date IS NULL OR (x.at AT TIME ZONE 'Asia/Taipei')::date>=$7) AND ($8::date IS NULL OR (x.at AT TIME ZONE 'Asia/Taipei')::date<=$8)"
    const [n] = await db.query('SELECT count(*)::int AS total' + where, args)
    return {
      items: await db.query(
        'SELECT company_id,actor,module,action,record_id,summary,at' +
          where +
          ' ORDER BY at DESC,module,record_id,action' +
          (q.export ? '' : ' LIMIT $9 OFFSET $10'),
        q.export ? args : [...args, q.pageSize, (q.page - 1) * q.pageSize]
      ),
      total: n!.total
    }
  })
}
