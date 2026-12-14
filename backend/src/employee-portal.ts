import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from './db.js'
import { principal } from './security.js'
import { ApiError, sendError } from './errors.js'
import { annualRemaining, resolveDuty } from './attendance-work.js'
import { check, dayKind, dutyForDate, type Duty } from './attendance-rules.js'
import { scheduledDuty } from './schedules.js'
import { taipeiDate } from './probation.js'
import { publishedSlips } from './payslips.js'
import { monthlyPunchOverview } from './punch-overview.js'

const monthInput = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })
const categories = ['審核結果','缺卡','職位','特休','薪資'] as const
const visible = ` FROM employee_publications p JOIN employees e ON e.company_id=p.company_id AND e.id=$1
 WHERE p.state='published' AND (p.department_id IS NULL OR p.department_id=e.department_id)
 AND (p.team_id IS NULL OR p.team_id=e.team_id) AND (NOT p.use_targets OR EXISTS(SELECT 1 FROM publication_targets t WHERE t.publication_id=p.id AND t.employee_id=e.id))
 AND (p.recipient IS NULL OR p.recipient=e.id) AND p.published_at<=now() AND (p.ends_at IS NULL OR p.ends_at>now())`
async function requests(db: Database, id: string, month: string) {
  return db.query<{date:string; title:string; status:string; kind:string; id:number}>(`SELECT * FROM (
    SELECT a.id,a.work_date::text AS date,coalesce(a.member_name,l.name) AS title,a.status,'leave' AS kind
    FROM attendance_leave_entries a JOIN attendance_settings l ON l.id=a.leave_id WHERE a.employee_id=$1
    UNION ALL SELECT id,work_date::text,CASE WHEN action='in' THEN '補上班卡' ELSE '補下班卡' END,status,'correction' FROM employee_punch_requests WHERE employee_id=$1
    UNION ALL SELECT id,work_date::text,'排休',status,'rest' FROM employee_schedule_days WHERE employee_id=$1 AND kind='rest'
    UNION ALL SELECT id,expense_date::text,'報銷',status,'expense' FROM expense_claims WHERE employee_id=$1
  ) r WHERE left(date,7)=$2 ORDER BY date DESC,kind,id DESC`,[id,month])
}
export function registerEmployeePortal(app: FastifyInstance, db: Database) {
  app.register(async api => {
    api.setErrorHandler((err, _req, reply) => sendError(reply, err))
    api.addHook('preHandler',async req => {
      if (!principal(req).session) throw new ApiError(401,'請使用員工帳號登入')
    })
    api.get('/profile', async req => (await db.query(`SELECT e.id,e.name,e.title,e.email,e.phone,e.hire_date::text AS hire,
        c.name AS company,d.name AS department,t.name AS team FROM employees e JOIN companies c ON c.id=e.company_id
        JOIN departments d ON d.id=e.department_id LEFT JOIN teams t ON t.id=e.team_id WHERE e.id=$1`,[principal(req).actor]))[0])
    api.get('/annual',async req => ({ days: await annualRemaining(db,principal(req).actor,taipeiDate()) }))
    api.get('/requests',async req => requests(db,principal(req).actor,monthInput.parse(req.query).month))
    api.get('/calendar',async req => {
      const {month}=monthInput.parse(req.query)
      const rows=await db.query<{date:string; config:Duty|null; scheduled:'work'|'rest'|null; name:string|null; holidays:Record<string,string>|null}>(`
        SELECT g.day::date::text AS date,d.config,s.kind AS scheduled,d.name,h.holidays FROM
        generate_series(($2||'-01')::date,($2||'-01')::date+interval '1 month - 1 day',interval '1 day') g(day)
        LEFT JOIN LATERAL (SELECT d.id,d.config,d.name FROM attendance_assignments a JOIN attendance_settings d ON a.duty_id=d.id
          JOIN employees e ON e.id=a.employee_id WHERE a.employee_id=$1 AND g.day::date BETWEEN greatest(e.hire_date,a.starts,d.starts) AND least(a.ends,d.ends,'infinity'::date)
          AND d.status IN ('published','retired') ORDER BY a.starts DESC LIMIT 1) d ON true
        LEFT JOIN employee_schedule_days s ON s.employee_id=$1 AND s.duty_id=d.id AND s.work_date=g.day::date AND s.status='published'
        LEFT JOIN attendance_holiday_calendars h ON h.year=extract(year FROM g.day) ORDER BY g.day`,[principal(req).actor,month])
      return rows.map(r => {
        const d = r.config && dutyForDate(scheduledDuty(r.config,r.date,r.scheduled),r.date)
        const kind = !d ? 'unassigned' : d.options?.calendarSource==='TW' && d.options.holidayRest && !r.holidays ? 'unknown' : dayKind(d,r.date,r.holidays ?? undefined)
        return {date:r.date,kind,duty:r.name,holiday:r.holidays?.[r.date] ?? '',hours:kind==='work' && d ? d.start+'–'+d.end : ''}
      })
    })
    api.post('/corrections', async req => {
      const x=z.object({date:z.iso.date(),time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),action:z.enum(['in','out']),reason:z.string().trim().min(1).max(500)}).parse(req.body)
      const id=principal(req).actor,today=taipeiDate()
      return db.transaction(async tx => {
        await tx.query('SELECT id FROM employees WHERE id=$1 FOR UPDATE',[id])
        const duty=await resolveDuty(tx,id,x.date), rule=duty.config.options?.correction
        check(duty.day==='work' && rule?.enabled && rule.types.includes(x.action),'該工作日的制度未開放此類補卡')
        const age=(Date.parse(today)-Date.parse(x.date))/86400000
        check(age>=0 && age<=rule.withinDays,'超過補卡申請期限')
        const cutoff=new Date(x.date.slice(0,7)+'-01T00:00:00Z')
        cutoff.setUTCMonth(cutoff.getUTCMonth()+2,0)
        cutoff.setUTCDate(Math.min(cutoff.getUTCDate(),rule.cutoffDay))
        check(today<=cutoff.toISOString().slice(0,10),'已超過當期補卡截止日')
        const nextDay=x.action==='out' && duty.config.end<duty.config.start && x.time<duty.config.start
        const date=nextDay ? new Date(Date.parse(x.date)+86400000).toISOString().slice(0,10) : x.date
        const at=date+'T'+x.time+':00+08:00'
        check(Date.parse(at)<=Date.now(),'補卡時間不可在未來')
        const [prior]=await tx.query<{id:number;status:string;matches:boolean}>(`
          SELECT id,status,requested_at=$4::timestamptz AND reason=$5 AS matches
          FROM employee_punch_requests WHERE employee_id=$1 AND work_date=$2 AND action=$3
          AND status IN ('pending','approved')`,[id,x.date,x.action,at,x.reason])
        if (prior?.matches) return {ok:true,id:prior.id,status:prior.status}
        if (prior) throw new ApiError(409,'已有此卡別的補卡申請')
        const original=await tx.query('SELECT 1 FROM attendance_punches WHERE employee_id=$1 AND work_date=$2 AND action=$3',[id,x.date,x.action])
        if (original.length) throw new ApiError(409,'已有此卡別的打卡紀錄')
        const [created]=await tx.query<{id:number;status:string}>(`INSERT INTO employee_punch_requests
          (employee_id,work_date,action,requested_at,reason) VALUES($1,$2,$3,$4,$5) RETURNING id,status`,[id,x.date,x.action,at,x.reason])
        return {ok:true,id:created!.id,status:created!.status}
      })
    })
    api.get('/publications',async req => db.query(`SELECT p.id,p.kind,p.title,p.body,p.requires_ack AS "requiresAck",
      p.published_at::date::text AS date,EXISTS(SELECT 1 FROM employee_publication_reads r WHERE r.publication_id=p.id AND r.employee_id=$1) AS read,
      EXISTS(SELECT 1 FROM employee_publication_reads r WHERE r.publication_id=p.id AND r.employee_id=$1 AND acknowledged_at IS NOT NULL) AS acknowledged`+visible+' ORDER BY p.published_at DESC,p.id DESC',[principal(req).actor]))
    api.post('/publications/:id/read',async req => {
      const id=z.coerce.number().int().positive().parse((req.params as {id:string}).id)
      const {ack}=z.object({ack:z.boolean()}).parse(req.body)
      const rows=await db.query(`INSERT INTO employee_publication_reads(employee_id,publication_id,acknowledged_at)
        SELECT e.id,p.id,CASE WHEN $3 AND p.requires_ack THEN now() END`+visible+` AND p.id=$2
        ON CONFLICT(employee_id,publication_id) DO UPDATE SET acknowledged_at=coalesce(employee_publication_reads.acknowledged_at,excluded.acknowledged_at) RETURNING publication_id`,[principal(req).actor,id,ack])
      if (!rows.length) throw new ApiError(404,'此內容尚未發布或不在可見範圍')
      return {ok:true}
    })
    async function prefs(id:string){
      const [row]=await db.query<{categories:string[]}>('SELECT categories FROM employee_notice_preferences WHERE employee_id=$1',[id])
      return row?.categories ?? categories
    }
    api.get('/preferences',async req=>({categories:await prefs(principal(req).actor)}))
    api.post('/preferences', async req => {
      const x=z.object({categories:z.array(z.enum(categories)).max(5)}).parse(req.body)
      await db.query('INSERT INTO employee_notice_preferences VALUES ($1,$2) ON CONFLICT(employee_id) DO UPDATE SET categories=excluded.categories',[principal(req).actor,[...new Set(x.categories)]])
      return {ok:true}
    })
    api.get('/notifications',async req => {
      const who=principal(req).actor, {month}=monthInput.parse(req.query)
      const enabled=new Set<string>(await prefs(who))
      const list:{date:string; category:string; title:string; path:string}[]=[]
      if(enabled.has('審核結果')) for(const r of await requests(db,who,month)){
        const status:Record<string,string>={approved:'已核准',published:'已發布',returned:'待補件',rejected:'已駁回'}
        if(status[r.status]) list.push({date:r.date,category:'審核結果',title:r.title+' · '+status[r.status],path:r.kind==='expense'?'/employee/requests/expenses/'+r.id:'/employee/requests/history'})
      }
      if(enabled.has('缺卡')){
        const record=(await monthlyPunchOverview(db,month,who)).get(who)
        for(const [date,issues] of Object.entries(record?.punchDays ?? {})) if(issues.some(i=>/缺卡|漏卡|未打卡|缺上班卡|缺下班卡/.test(i))) list.push({date,category:'缺卡',title:issues.join('、'),path:'/employee/attendance'})
      }
      if(enabled.has('職位')) for(const r of await db.query<{date:string;title:string}>(`SELECT coalesce(effective_date,occurred_at::date)::text AS date,after_summary->>'title' AS title FROM audit_events WHERE entity_type='employee' AND entity_id=$1 AND after_summary ? 'title' AND before_summary->>'title' IS DISTINCT FROM after_summary->>'title' AND to_char(coalesce(effective_date,occurred_at::date),'YYYY-MM')=$2 AND coalesce(effective_date,occurred_at::date)<=$3`,[who,month,taipeiDate()])) list.push({...r,category:'職位',title:'職務異動 · '+r.title,path:'/employee/me/profile'})
      if(enabled.has('薪資')) for(const slip of await publishedSlips(db,who)) if(slip.month===month) list.push({date:slip.paid,category:'薪資',title:slip.month+' 薪資單已發布',path:'/employee/me/slips'})
      if(enabled.has('特休') && month===taipeiDate().slice(0,7)) list.push({date:taipeiDate(),category:'特休',title:'可用特休 '+Number((await annualRemaining(db,who,taipeiDate())).toFixed(2))+' 天',path:'/employee/attendance/annual'})
      return list.sort((a,b)=>b.date.localeCompare(a.date))
    })
    api.post('/feedback',async req=>{
      const x=z.object({body:z.string().trim().min(1).max(2000)}).parse(req.body)
      await db.query('INSERT INTO employee_feedback(employee_id,body) VALUES($1,$2)',[principal(req).actor,x.body])
      return {ok:true}
    })
    api.get('/feedback',async req=>db.query('SELECT id,body,created_at::date::text AS date FROM employee_feedback WHERE employee_id=$1 ORDER BY id DESC',[principal(req).actor]))
  },{prefix:'/api/v1/employee-portal'})
}
