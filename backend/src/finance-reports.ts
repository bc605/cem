import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import type { Database } from './db.js'
import { covers, grants, idSchema, paging, scoped, type ResolveActor } from './finance-scope.js'
import { denied, invalid, operator } from './settlement.js'
export function registerReports(api: FastifyInstance, db: Database, identify: ResolveActor) {
  api.get('/finance-reports', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const q = paging
      .extend({
        companyId: idSchema.optional(),
        departmentId: idSchema.optional(),
        from: z.iso.date(),
        to: z.iso.date()
      })
      .parse(req.query)
    if (q.from > q.to) invalid('起日不可晚於迄日')
    const rights = await grants(db, who, 'reports.view')
    if (!rights.length) denied()
    const companies = await db.query<{ id: number; name: string }>(
      'SELECT id,name FROM companies WHERE id=ANY($1::int[]) ORDER BY id',
      [[...new Set(rights.map((r) => r.company_id))]]
    )
    const company = q.companyId ?? companies[0]?.id
    if (!company || !companies.some((c) => c.id === company)) denied()
    const all = covers(rights, company, null)
    const departments = await db.query<{ id: number; name: string }>(
      'SELECT id,name FROM departments WHERE company_id=$1 AND ($2::boolean OR id=ANY($3::int[])) ORDER BY name',
      [company, all, rights.filter((r) => r.company_id === company).map((r) => r.department_id)]
    )
    if (q.departmentId && !departments.some((d) => d.id === q.departmentId)) denied()
    const ids = q.departmentId ? [q.departmentId] : departments.map((d) => d.id)
    const whole = all && !q.departmentId
    const args = [company, ids, q.from, q.to]
    const scope = `WITH lines AS (SELECT * FROM finance_ledger_lines WHERE company_id=$1 AND department_id=ANY($2::int[]) AND business_date<=$4::date), period AS (SELECT * FROM lines WHERE business_date>=$3::date)`
    const flow = await db.query(
      scope +
        ` SELECT currency,d.name AS department,p.name AS project,
    sum(CASE WHEN l.debit='bank' AND l.credit<>'clearing' THEN amount ELSE 0 END)::text AS income,
    sum(CASE WHEN l.credit='bank' AND l.debit<>'clearing' THEN amount ELSE 0 END)::text AS expense
    FROM period l JOIN departments d ON d.id=l.department_id LEFT JOIN crm_projects p ON p.id=l.project_id
    WHERE 'bank' IN (l.debit,l.credit) AND 'clearing' NOT IN (l.debit,l.credit)
    GROUP BY currency,d.id,p.id ORDER BY currency,d.name,p.name`,
      args
    )
    const cashflow = await db.query(
      scope +
        ` SELECT currency,coalesce(t.class,'unassigned') AS classification,sum(CASE WHEN debit='bank' THEN amount ELSE 0 END)::text AS income,sum(CASE WHEN credit='bank' THEN amount ELSE 0 END)::text AS expense FROM period l LEFT JOIN finance_entry_cash_tags t USING(voucher_id,item) WHERE 'bank' IN (debit,credit) AND 'clearing' NOT IN (debit,credit) GROUP BY currency,t.class ORDER BY currency,classification`,
      args
    )
    const balances = await db.query(
      scope +
        `, balances AS (
   SELECT currency,debit AS code,amount,business_date FROM lines UNION ALL SELECT currency,credit,-amount,business_date FROM lines
   UNION ALL SELECT currency,'bank',opening,opened FROM finance_accounts WHERE company_id=$1 AND opened<=$4 AND $5::boolean
   UNION ALL SELECT currency,'opening_equity',-opening,opened FROM finance_accounts WHERE company_id=$1 AND opened<=$4 AND $5::boolean)
   SELECT currency,code,s.name,s.family,sum(CASE WHEN s.family IN ('asset','expense') THEN amount ELSE -amount END)::text AS balance,
   sum(CASE WHEN business_date<$3 THEN 0 WHEN s.family IN ('asset','expense') THEN amount ELSE -amount END)::text AS movement
   FROM balances b JOIN finance_subjects s USING(code) GROUP BY currency,code,s.name,s.family ORDER BY currency,code`,
      [...args, whole]
    )
    const accounts = whole
      ? await db.query(
          `SELECT b.id,b.name,b.kind,b.currency,(b.opening+coalesce(sum(CASE WHEN v.business_date<=$2 THEN CASE WHEN p.incoming THEN p.amount ELSE -p.amount END ELSE 0 END),0))::text AS balance
   FROM finance_accounts b LEFT JOIN finance_payments p ON p.account_id=b.id LEFT JOIN finance_vouchers v ON v.id=p.voucher_id WHERE b.company_id=$1 AND b.opened<=$2 GROUP BY b.id ORDER BY b.currency,b.name`,
          [company, q.to]
        )
      : []
    const entries = await db.query(
      scope +
        ` SELECT voucher_id AS id,business_date::text AS date,l.kind,l.currency,d.name AS department,p.name AS project,dr.name AS debit,cr.name AS credit,l.amount::text,l.claim_id,l.invoice_id
   FROM period l JOIN departments d ON d.id=l.department_id LEFT JOIN crm_projects p ON p.id=l.project_id JOIN finance_subjects dr ON dr.code=l.debit JOIN finance_subjects cr ON cr.code=l.credit
   ORDER BY business_date DESC,voucher_id DESC,item LIMIT $5 OFFSET $6`,
      [...args, q.pageSize, (q.page - 1) * q.pageSize]
    )
    const [n] = await db.query(scope + ' SELECT count(*)::int AS total FROM period', args)
    return {
      companies,
      company,
      departments,
      whole,
      flow,
      cashflow,
      balances,
      accounts,
      entries,
      total: n!.total
    }
  })
}
