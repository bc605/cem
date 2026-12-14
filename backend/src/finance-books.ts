import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import type { Database, SqlExecutor } from './db.js'
import {
  covers,
  grants,
  idSchema,
  scoped,
  type ResolveActor,
  type FinanceActor
} from './finance-scope.js'
import {
  bank,
  cents,
  command,
  conflict,
  decimal,
  denied,
  invalid,
  openPeriod,
  operator,
  positive
} from './settlement.js'
const iso = z.iso.date(),
  money = z.string().regex(/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/)
const transfer = z.object({
  from: idSchema,
  to: idSchema,
  version: idSchema,
  departmentId: idSchema,
  date: iso,
  amount: positive,
  fee: money,
  reason: z.string().trim().min(1).max(250)
})
const journal = z.object({
  companyId: idSchema,
  date: iso,
  currency: z.string().regex(/^[A-Z]{3}$/),
  reason: z.string().trim().min(1).max(250),
  opening: z.boolean().default(false),
  lines: z
    .array(z.object({ departmentId: idSchema, debit: z.string(), credit: z.string(), amount: positive }))
    .min(1)
    .max(500)
})
const period = z.object({ companyId: idSchema, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })
async function companyRight(tx: SqlExecutor, who: FinanceActor, key: string, id: number) {
  if (!covers(await grants(tx, who, key), id, null)) denied()
}
async function source(
  tx: SqlExecutor,
  company: number,
  currency: string,
  reason: string,
  reversal: number | null = null
) {
  const [r] = await tx.query<{ id: number }>(
    'INSERT INTO finance_journal_sources(company_id,currency,description,reversal_of) VALUES($1,$2,$3,$4) RETURNING id',
    [company, currency, reason, reversal]
  )
  return r!.id
}
async function voucher(tx: SqlExecutor, id: number, kind: string, date: string, actor: string) {
  const [v] = await tx.query<{ id: number }>(
    'INSERT INTO finance_vouchers(source_id,kind,business_date,actor) VALUES($1,$2,$3,$4) RETURNING id',
    [id, kind, date, actor]
  )
  return v!.id
}
export function registerBooks(api: FastifyInstance, db: Database, identify: ResolveActor) {
  api.post('/account-transfers', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = transfer.parse(req.body)
    if (f.from === f.to) invalid('轉入及轉出帳戶須不同')
    return db.transaction(async (tx) => {
      const banks: Awaited<ReturnType<typeof bank>>[] = [] // 固定鎖定順序，避免相反方向互轉互相等待
      for (const id of [f.from, f.to].sort((a, b) => a - b)) banks.push(await bank(tx, who, id, true))
      const a = banks.find((b) => b.id === f.from)!,
        b = banks.find((b) => b.id === f.to)!
      const rights = await grants(tx, who, 'bank.transfer')
      for (const acct of banks)
        if (
          !(acct.departments.length ? acct.departments : [null]).every((d) =>
            covers(rights, acct.company_id, d)
          )
        )
          denied()
      if (a.company_id !== b.company_id || a.currency !== b.currency) invalid('互轉限同公司及同幣別')
      if (
        !banks.every((x) => !x.departments.length || x.departments.includes(f.departmentId)) ||
        !(
          await tx.query('SELECT id FROM departments WHERE id=$1 AND company_id=$2', [
            f.departmentId,
            a.company_id
          ])
        ).length
      )
        denied()
      return command(tx, req, actor, f, async () => {
        if (f.version !== a.version) conflict('帳戶資料已變更')
        if (f.date < a.opened || f.date < b.opened) invalid('交易日早於帳戶期初')
        await openPeriod(tx, a.company_id, f.date)
        const id = await source(tx, a.company_id, a.currency, f.reason)
        const out = await voucher(tx, id, 'transfer_out', f.date, actor),
          inc = await voucher(tx, id, 'transfer_in', f.date, actor)
        await tx.query(
          "INSERT INTO finance_entries(voucher_id,item,debit,credit,amount,department_id) VALUES($1,0,'clearing','bank',$3,$4),($2,0,'bank','clearing',$3,$4)",
          [out, inc, f.amount, f.departmentId]
        )
        if (cents(f.fee) > 0n)
          await tx.query(
            "INSERT INTO finance_entries(voucher_id,item,debit,credit,amount,department_id) VALUES($1,1,'fee','bank',$2,$3)",
            [out, f.fee, f.departmentId]
          )
        await tx.query(
          'INSERT INTO finance_payments(account_id,voucher_id,source_id,amount,incoming) VALUES($1,$2,$3,$4,false),($5,$6,$3,$7,true)',
          [a.id, out, id, decimal(cents(f.amount) + cents(f.fee)), b.id, inc, f.amount]
        )
        await tx.query('UPDATE finance_accounts SET version=version+1 WHERE id=ANY($1::int[])', [
          [a.id, b.id]
        ])
        return { id }
      })
    })
  })
  api.get('/book-options', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const rights = await grants(db, who, 'books.view')
    const ids = rights.filter((r) => r.department_id === null).map((r) => r.company_id)
    if (!ids.length) denied()
    return {
      companies: await db.query('SELECT id,name FROM companies WHERE id=ANY($1::int[]) ORDER BY name', [
        ids
      ]),
      departments: await db.query(
        'SELECT id,name,company_id FROM departments WHERE company_id=ANY($1::int[]) ORDER BY name',
        [ids]
      ),
      subjects: await db.query(
        'SELECT code,name,family,company_id FROM finance_subjects WHERE active AND (company_id IS NULL OR company_id=ANY($1::int[])) ORDER BY code',
        [ids]
      ),
      cashClasses: await db.query(
        'SELECT company_id,subject,class FROM finance_cash_classes WHERE company_id=ANY($1::int[]) ORDER BY subject',
        [ids]
      ),
      mappings: await db.query(
        'SELECT company_id,category,subject FROM finance_category_subjects WHERE company_id=ANY($1::int[]) ORDER BY category',
        [ids]
      ),
      editable: (await grants(db, who, 'books.manage'))
        .filter((r) => r.department_id === null)
        .map((r) => r.company_id),
      closable: (await grants(db, who, 'books.close'))
        .filter((r) => r.department_id === null)
        .map((r) => r.company_id)
    }
  })
  const subject = z.object({
    companyId: idSchema,
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,20}$/),
    name: z.string().trim().min(1).max(80),
    family: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense'])
  })
  api.post('/book-subjects', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = subject.parse(req.body)
    return db.transaction(async (tx) => {
      await companyRight(tx, who, 'books.manage', f.companyId)
      return command(tx, req, actor, f, async () => {
        await tx.query('INSERT INTO finance_subjects(code,name,family,company_id) VALUES($1,$2,$3,$4)', [
          f.companyId + '-' + f.code,
          f.name,
          f.family,
          f.companyId
        ])
        return { ok: true }
      })
    })
  })
  api.post('/book-cash-classes', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = z
        .object({
          companyId: idSchema,
          subject: z.string(),
          classification: z.enum(['operating', 'investing', 'financing'])
        })
        .parse(req.body)
    return db.transaction(async (tx) => {
      await companyRight(tx, who, 'books.manage', f.companyId)
      return command(tx, req, actor, f, async () => {
        if (
          !(
            await tx.query(
              'SELECT code FROM finance_subjects WHERE code=$1 AND active AND (company_id IS NULL OR company_id=$2)',
              [f.subject, f.companyId]
            )
          ).length
        )
          invalid('科目不適用')
        await tx.query(
          'INSERT INTO finance_cash_classes VALUES($1,$2,$3) ON CONFLICT(company_id,subject) DO UPDATE SET class=excluded.class',
          [f.companyId, f.subject, f.classification]
        )
        return { ok: true }
      })
    })
  })
  api.post('/book-mappings', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = z
        .object({
          companyId: idSchema,
          category: z.string().trim().min(1).max(100),
          subject: z.string()
        })
        .parse(req.body)
    return db.transaction(async (tx) => {
      await companyRight(tx, who, 'books.manage', f.companyId)
      return command(tx, req, actor, f, async () => {
        if (
          !(
            await tx.query(
              "SELECT code FROM finance_subjects WHERE code=$1 AND active AND family='expense' AND (company_id IS NULL OR company_id=$2)",
              [f.subject, f.companyId]
            )
          ).length
        )
          invalid('請選擇此公司的費用科目')
        await tx.query(
          'INSERT INTO finance_category_subjects VALUES($1,$2,$3) ON CONFLICT(company_id,category) DO UPDATE SET subject=excluded.subject',
          [f.companyId, f.category, f.subject]
        )
        return { ok: true }
      })
    })
  })
  for (const preview of [true, false])
    api.post('/book-journals/' + (preview ? 'preview' : 'post'), scoped, async (req) => {
      const who = identify(req),
        actor = operator(who),
        f = journal.parse(req.body)
      return db.transaction(async (tx) => {
        await companyRight(tx, who, 'books.manage', f.companyId)
        const depts = await tx.query('SELECT id FROM departments WHERE company_id=$1', [f.companyId])
        const subjects = await tx.query(
          "SELECT code FROM finance_subjects WHERE active AND (company_id=$1 OR company_id IS NULL) AND code NOT IN ('bank','receivable','payable','clearing')",
          [f.companyId]
        )
        for (const l of f.lines)
          if (
            l.debit === l.credit ||
            !depts.some((d) => d.id === l.departmentId) ||
            ![l.debit, l.credit].every((s) => subjects.some((x) => x.code === s))
          )
            invalid('部門或借貸科目不適用，資金與應收付請使用來源單據')
        const total = decimal(f.lines.reduce((n, l) => n + cents(l.amount), 0n))
        if (preview) return { total }
        return command(tx, req, actor, f, async () => {
          await openPeriod(tx, f.companyId, f.date)
          const id = await source(tx, f.companyId, f.currency, f.reason),
            v = await voucher(tx, id, f.opening ? 'opening' : 'journal', f.date, actor)
          for (const [i, l] of f.lines.entries())
            await tx.query(
              'INSERT INTO finance_entries(voucher_id,item,debit,credit,amount,department_id) VALUES($1,$2,$3,$4,$5,$6)',
              [v, i, l.debit, l.credit, l.amount, l.departmentId]
            )
          return { id: v, total }
        })
      })
    })
  api.post('/book-journals/reverse', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = z
        .object({ id: idSchema, date: iso, reason: z.string().trim().min(1).max(250) })
        .parse(req.body)
    return db.transaction(async (tx) => {
      const [row] = await tx.query<{ company_id: number; currency: string; date: string }>(
        "SELECT s.company_id,s.currency,v.business_date::text AS date FROM finance_vouchers v JOIN finance_journal_sources s ON s.id=v.source_id WHERE v.id=$1 AND v.kind IN ('opening','journal') FOR UPDATE OF v",
        [f.id]
      )
      if (!row) invalid('請選擇可沖銷的手工傳票')
      await companyRight(tx, who, 'books.manage', row.company_id)
      return command(tx, req, actor, f, async () => {
        if (f.date < row.date) invalid('沖銷日早於原傳票')
        await openPeriod(tx, row.company_id, f.date)
        const src = await source(tx, row.company_id, row.currency, f.reason, f.id),
          id = await voucher(tx, src, 'reversal', f.date, actor)
        await tx.query(
          'INSERT INTO finance_entries SELECT $1,item,credit,debit,amount,department_id,project_id FROM finance_entries WHERE voucher_id=$2',
          [id, f.id]
        )
        return { id }
      })
    })
  })
  for (const close of [false, true])
    api.post('/book-periods/' + (close ? 'close' : 'preview'), scoped, async (req) => {
      const who = identify(req),
        actor = operator(who),
        f = period.parse(req.body)
      return db.transaction(async (tx) => {
        await companyRight(tx, who, close ? 'books.close' : 'books.view', f.companyId)
        const month = f.month + '-01'
        async function check() {
          const rows = await tx.query(
            `SELECT currency,sum(amount)::text AS debit,sum(amount)::text AS credit,count(DISTINCT voucher_id)::int AS vouchers FROM finance_ledger_lines WHERE company_id=$1 AND business_date >= $2::date AND business_date < $2::date+interval '1 month' GROUP BY currency ORDER BY currency`,
            [f.companyId, month]
          )
          const [row] = await tx.query(
            'SELECT true AS closed FROM finance_periods WHERE company_id=$1 AND month >= $2 AND closed LIMIT 1',
            [f.companyId, month]
          )
          const entries = await tx.query(
            `SELECT l.voucher_id AS id,l.business_date::text AS date,l.kind,l.currency,l.amount::text,dr.name AS debit,cr.name AS credit,d.name AS department,coalesce(s.description,'') AS reason,s.reversal_of FROM finance_ledger_lines l JOIN departments d ON d.id=l.department_id JOIN finance_subjects dr ON dr.code=l.debit JOIN finance_subjects cr ON cr.code=l.credit LEFT JOIN finance_journal_sources s ON s.id=l.source_id WHERE l.company_id=$1 AND l.business_date >= $2::date AND l.business_date < $2::date +interval '1 month' ORDER BY l.business_date DESC,l.voucher_id DESC,l.item`,
            [f.companyId, month]
          )
          const differences = await tx.query(
            `WITH book AS (
      SELECT currency, sum(CASE WHEN debit='bank' THEN amount WHEN credit='bank' THEN -amount ELSE 0 END) AS cash,
        sum(CASE WHEN credit='payable' THEN amount WHEN debit='payable' THEN -amount ELSE 0 END) AS ap,
        sum(CASE WHEN debit='receivable' THEN amount WHEN credit='receivable' THEN -amount ELSE 0 END) AS ar
      FROM finance_ledger_lines WHERE company_id=$1 AND business_date<$2::date+interval '1 month' GROUP BY currency),
      source AS (SELECT b.currency,CASE WHEN p.incoming THEN p.amount ELSE -p.amount END AS cash,CASE WHEN p.claim_id IS NULL THEN 0 ELSE -p.amount END AS ap,CASE WHEN p.invoice_id IS NULL THEN 0 ELSE -p.amount END AS ar FROM finance_payments p JOIN finance_accounts b ON b.id=p.account_id JOIN finance_vouchers v ON v.id=p.voucher_id WHERE b.company_id=$1 AND v.business_date<$2::date+interval '1 month'
       UNION ALL SELECT c.content->>'currency',0,o.original,0 FROM finance_payables o JOIN expense_claims c ON c.id=o.claim_id JOIN finance_vouchers v ON v.id=o.voucher_id WHERE c.company_id=$1 AND v.business_date<$2::date+interval '1 month'
       UNION ALL SELECT i.content->>'currency',0,0,o.original FROM finance_receivables o JOIN client_invoices i ON i.id=o.invoice_id JOIN departments d ON d.id=i.department_id JOIN finance_vouchers v ON v.id=o.voucher_id WHERE d.company_id=$1 AND v.business_date<$2::date+interval '1 month'),
      totals AS (SELECT currency,sum(cash) AS cash,sum(ap) AS ap,sum(ar) AS ar FROM source GROUP BY currency)
      SELECT currency,(coalesce(b.cash,0)-coalesce(t.cash,0))::text AS cash,(coalesce(b.ap,0)-coalesce(t.ap,0))::text AS payable,(coalesce(b.ar,0)-coalesce(t.ar,0))::text AS receivable FROM book b FULL JOIN totals t USING(currency)
      WHERE coalesce(b.cash,0)<>coalesce(t.cash,0) OR coalesce(b.ap,0)<>coalesce(t.ap,0) OR coalesce(b.ar,0)<>coalesce(t.ar,0)`,
            [f.companyId, month]
          )
          return { closed: !!row?.closed, rows, entries, differences }
        }
        if (!close) return check()
        return command(tx, req, actor, f, async () => {
          await tx.query('SELECT id FROM companies WHERE id=$1 FOR UPDATE', [f.companyId])
          const later = await tx.query(
            'SELECT month FROM finance_periods WHERE company_id=$1 AND month>$2 AND closed LIMIT 1',
            [f.companyId, month]
          )
          if (later.length) conflict('此月份已納入後續結帳')
          await tx.query(
            'INSERT INTO finance_periods(company_id,month) VALUES($1,$2) ON CONFLICT DO NOTHING',
            [f.companyId, month]
          )
          const [p] = await tx.query(
            'SELECT closed FROM finance_periods WHERE company_id=$1 AND month=$2 FOR UPDATE',
            [f.companyId, month]
          )
          if (p?.closed) conflict('本期已結帳')
          if ((await check()).differences.length) conflict('總帳與收付、應收或應付明細有差額，請先核對')
          await tx.query('UPDATE finance_periods SET closed=true WHERE company_id=$1 AND month=$2', [
            f.companyId,
            month
          ])
          await tx.query('INSERT INTO finance_period_history(company_id,month,actor) VALUES($1,$2,$3)', [
            f.companyId,
            month,
            actor
          ])
          return check()
        })
      })
    })
}
