import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import { ApiError } from './errors.js'
import { allowed, departments, getClaim } from './expense-claims.js'
import {
  covers,
  grants,
  idSchema,
  isAdmin,
  scoped,
  type FinanceActor,
  type ResolveActor
} from './finance-scope.js'

const money = z.string().regex(/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/)
export const cents = (s: string) =>
  BigInt(s.split('.')[0]!) * 100n + BigInt((s.split('.')[1] ?? '').padEnd(2, '0'))
export const decimal = (n: bigint) => String(n / 100n) + '.' + String(n % 100n).padStart(2, '0')
export const positive = money.refine((s) => Number(s) > 0)
export const byDate = z.object({ date: z.iso.date(), version: idSchema })
const accountForm = z.object({
  kind: z.enum(['bank','petty']).default('bank'),
  name: z.string().trim().min(1).max(100),
  companyId: idSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  opening: money,
  opened: z.iso.date(),
  departments: z.array(idSchema).max(500)
})
const bankLine = z.object({
  date: z.iso.date(),
  reference: z.string().trim().min(1).max(120),
  amount: positive,
  direction: z.enum(['in', 'out']).default('out')
})
const statement = z.object({ version: idSchema, lines: z.array(bankLine).min(1).max(1000) })
export const requestId = (req: FastifyRequest) => idSchema.parse((req.params as { id: string }).id)
export function denied(): never {
  throw new ApiError(403, '缺少此公司、部門或帳戶的操作權限')
}
export function invalid(message: string): never {
  throw new ApiError(422, message)
}
export function conflict(message: string): never {
  throw new ApiError(409, message)
}
export function operator(who: FinanceActor) {
  if (isAdmin(who)) return 'admin:' + who.id
  if (who === null) return 'local-dev-admin'
  return denied()
}
type Account = {
  id: number
  company_id: number
  currency: string
  name: string
  opened: string
  version: number
  departments: number[]
  balance: string
}
const accountSelect = `SELECT b.id,b.kind,b.company_id,b.currency,b.name,b.opened::text,b.version,
 ARRAY(SELECT department_id FROM finance_account_departments WHERE account_id=b.id) AS departments,
 (b.opening+coalesce((SELECT sum(CASE WHEN p.incoming THEN p.amount ELSE -p.amount END) FROM finance_payments p WHERE p.account_id=b.id),0))::text AS balance FROM finance_accounts b`
async function bankRights(tx: SqlExecutor, who: FinanceActor, b: Account, key: string) {
  const rights = await grants(tx, who, key)
  return (b.departments.length ? b.departments : [null]).every((d) =>
    covers(rights, b.company_id, d)
  )
}
export async function bank(tx: SqlExecutor, who: FinanceActor, id: number, lock = false) {
  const [b] = await tx.query<Account>(
    accountSelect + ' WHERE b.id=$1' + (lock ? ' FOR UPDATE OF b' : ''),
    [id]
  )
  if (!b || !(await bankRights(tx, who, b, 'bank.view'))) throw new ApiError(404, '找不到帳戶')
  return b
}
export async function command(
  tx: SqlExecutor,
  req: FastifyRequest,
  actor: string,
  input: object,
  work: () => Promise<object>
) {
  const key = z.string().min(1).max(160).parse(req.headers['idempotency-key'])
  const body = JSON.stringify({ path: req.url, input })
  const inserted = await tx.query(
    'INSERT INTO finance_commands(actor,retry_key,input) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING actor',
    [actor, key, body]
  )
  if (!inserted.length) {
    const [prior] = await tx.query(
      'SELECT result,input=$3::jsonb AS same FROM finance_commands WHERE actor=$1 AND retry_key=$2',
      [actor, key, body]
    )
    if (!prior?.same) conflict('此操作識別碼已用於其他內容')
    return prior.result
  }
  const result = await work()
  await tx.query('UPDATE finance_commands SET result=$3 WHERE actor=$1 AND retry_key=$2', [
    actor,
    key,
    JSON.stringify(result)
  ])
  return result
}
export async function openPeriod(tx: SqlExecutor, company: number, date: string) {
  const month = date.slice(0, 7) + '-01'
  // A posting in an earlier month would also change every later closing balance.
  await tx.query('SELECT id FROM companies WHERE id=$1 FOR SHARE', [company])
  const closed = await tx.query(
    'SELECT month FROM finance_periods WHERE company_id=$1 AND month >= $2 AND closed LIMIT 1',
    [company, month]
  )
  if (closed.length) conflict('此日期已納入結帳，請選擇尚未結帳的期間')
  await tx.query(
    'INSERT INTO finance_periods(company_id,month) VALUES($1,$2) ON CONFLICT DO NOTHING',
    [company, month]
  )
}
type Part = { item: number; department: number; project: number | null; category?:string; value: bigint }
function apportion(parts: Part[], amount: bigint, total: bigint) {
  const shares = parts.map((p) => ({
    ...p,
    value: (p.value * amount) / total,
    remainder: (p.value * amount) % total
  }))
  let extra = amount - shares.reduce((sum, p) => sum + p.value, 0n)
  shares.sort((a, b) =>
    a.remainder === b.remainder ? a.item - b.item : a.remainder > b.remainder ? -1 : 1
  )
  for (const part of shares) {
    if (extra === 0n) break
    part.value++
    extra--
  }
  return shares.filter((p) => p.value > 0n)
}
async function voucher(
  tx: SqlExecutor,
  claim: number,
  kind: 'post' | 'payment',
  date: string,
  actor: string,
  parts: Part[]
) {
  const debit = kind === 'post' ? 'expense' : 'payable',
    credit = kind === 'post' ? 'payable' : 'bank'
  const subjects = await tx.query(
    'SELECT code FROM finance_subjects WHERE code=ANY($1::text[]) AND active FOR SHARE',
    [[debit, credit]]
  )
  if (subjects.length !== 2) invalid('傳票科目未啟用')
  const [v] = await tx.query<{ id: number }>(
    'INSERT INTO finance_vouchers(claim_id,kind,business_date,actor) VALUES($1,$2,$3,$4) RETURNING id',
    [claim, kind, date, actor]
  )
  await tx.query(
    `INSERT INTO finance_entries SELECT $1,x.item,coalesce(m.subject,$2),$3,x.amount,x.department,x.project FROM
    jsonb_to_recordset($4::jsonb) x(item int,amount numeric,department int,project int,category text) JOIN departments d ON d.id=x.department LEFT JOIN finance_category_subjects m ON m.company_id=d.company_id AND m.category=x.category`,
    [
      v!.id,
      debit,
      credit,
      JSON.stringify(
        parts.map((p) => ({
          item: p.item,
          department: p.department,
          category:p.category??null,
          project: p.project,
          amount: decimal(p.value)
        }))
      )
    ]
  )
  return v!.id
}
export function registerSettlement(api: FastifyInstance, db: Database, identify: ResolveActor) {
  api.get('/bank-accounts', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const view = await grants(db, who, 'bank.view'),
      manage = await grants(db, who, 'bank.manage')
    if (!view.length) denied()
    const companyIds = view.map((g) => g.company_id)
    const companies = await db.query(
      'SELECT id,name FROM companies WHERE id=ANY($1::int[]) ORDER BY name',
      [companyIds.filter((id) => covers(view, id, null) && covers(manage, id, null))]
    )
    const depts = await db.query(
      'SELECT id,name,company_id FROM departments WHERE company_id=ANY($1::int[]) ORDER BY name',
      [companies.map((c) => c.id)]
    )
    const rows = await db.query<Account>(
      accountSelect + ' WHERE b.company_id=ANY($1::int[]) ORDER BY b.name,b.id',
      [companyIds]
    )
    const items = rows.filter((b) =>
      (b.departments.length ? b.departments : [null]).every((d) => covers(view, b.company_id, d))
    )
    return { items, companies, departments: depts }
  })
  api.post('/bank-accounts', scoped, async (req) => {
    const who = identify(req),
      actor = operator(who),
      f = accountForm.parse(req.body)
    return db.transaction(async (tx) => {
      for (const key of ['bank.manage', 'bank.view'])
        if (!covers(await grants(tx, who, key), f.companyId, null)) denied()
      return command(tx, req, actor, f, async () => {
        await openPeriod(tx,f.companyId,f.opened)
        const ds = await tx.query(
          'SELECT id FROM departments WHERE company_id=$1 AND id=ANY($2::int[]) FOR SHARE',
          [f.companyId, f.departments]
        )
        if (ds.length !== f.departments.length) invalid('使用部門重複或不屬於此公司')
        const [b] = await tx.query(
          'INSERT INTO finance_accounts(company_id,name,currency,opening,opened,kind) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
          [f.companyId, f.name, f.currency, f.opening, f.opened,f.kind]
        )
        await tx.query('INSERT INTO finance_account_departments SELECT $1,unnest($2::int[])', [
          b!.id,
          f.departments
        ])
        return { id: b!.id }
      })
    })
  })
  for (const action of ['post', 'pay'] as const) {
    api.post('/expense-claims/:id/' + action, scoped, async (req) => {
      const who = identify(req),
        actor = operator(who),
        id = requestId(req)
      const f =
        action === 'pay'
          ? byDate.extend({ accountId: idSchema, amount: positive }).parse(req.body)
          : byDate.parse(req.body)
      return db.transaction(async (tx) => {
        const c = await getClaim(tx, who, id, true)
        if (!(await allowed(tx, who, c, 'finance.' + action))) denied()
        const pay =
          'accountId' in f
            ? (f as z.infer<typeof byDate> & { accountId: number; amount: string })
            : null
        const b = pay ? await bank(tx, who, pay.accountId, true) : null
        if (
          b &&
          (b.company_id !== c.company_id ||
            b.currency !== c.content.currency ||
            (b.departments.length && !departments(c).every((d) => b.departments.includes(d))))
        )
          denied()
        return command(tx, req, actor, f, async () => {
          if (c.status !== 'approved' || c.version !== f.version)
            conflict('單據狀態或版本已變更，請重新整理')
          await openPeriod(tx, c.company_id, f.date)
          let voucherId: number
          if (!pay) {
            if (
              await tx
                .query('SELECT 1 FROM finance_payables WHERE claim_id=$1', [id])
                .then((rows) => rows.length)
            )
              conflict('此單已過帳')
            const parts = c.content.lines
              .flatMap((l) => l.allocations.map(a=>({...a,category:l.category})))
              .map((a, item) => ({
                item,
                category:a.category,
                department: a.departmentId,
                project: a.projectId,
                value: cents(a.amount)
              }))
            const total = parts.reduce((s, p) => s + p.value, 0n)
            if (!total || c.content.lines.reduce((s, l) => s + cents(l.amount), 0n) !== total)
              invalid('請款分攤未平衡')
            voucherId = await voucher(tx, id, 'post', f.date, actor, parts)
            await tx.query('INSERT INTO finance_payables VALUES($1,$2,$3,$3)', [
              id,
              voucherId,
              decimal(total)
            ])
          } else {
            const [open] = await tx.query<{ outstanding: string; date: string }>(
              `SELECT o.outstanding::text,v.business_date::text AS date FROM finance_payables o JOIN finance_vouchers v ON v.id=o.voucher_id WHERE o.claim_id=$1 FOR UPDATE OF o`,
              [id]
            )
            if (!open) conflict('請先過帳')
            if (f.date < open.date || f.date < b!.opened)
              invalid('付款日不可早於過帳日或帳戶期初日')
            const amount = cents(pay.amount),
              total = cents(open.outstanding)
            if (amount > total) invalid('付款金額超過應付餘額')
            const remaining = await tx.query<{
              item: number
              department: number
              project: number | null
              amount: string
            }>(
              `SELECT e.item,e.department_id AS department,e.project_id AS project,
              sum(CASE WHEN v.kind='post' THEN e.amount ELSE -e.amount END)::text AS amount FROM finance_entries e JOIN finance_vouchers v ON v.id=e.voucher_id
              WHERE v.claim_id=$1 GROUP BY e.item,e.department_id,e.project_id ORDER BY e.item`,
              [id]
            )
            const parts = apportion(
              remaining.map((p) => ({ ...p, value: cents(p.amount) })),
              amount,
              total
            )
            voucherId = await voucher(tx, id, 'payment', f.date, actor, parts)
            await tx.query(
              'INSERT INTO finance_payments(account_id,claim_id,voucher_id,amount) VALUES($1,$2,$3,$4)',
              [b!.id, id, voucherId, pay.amount]
            )
            await tx.query(
              'UPDATE finance_payables SET outstanding=outstanding-$2 WHERE claim_id=$1',
              [id, pay.amount]
            )
            await tx.query('UPDATE finance_accounts SET version=version+1 WHERE id=$1', [b!.id])
          }
          await tx.query('UPDATE expense_claims SET version=version+1 WHERE id=$1', [id])
          return { id, voucherId, version: c.version + 1 }
        })
      })
    })
  }
  api.get('/expense-claims/:id/ledger', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const c = await getClaim(db, who, requestId(req))
    if (!(await allowed(db, who, c, 'expense.view'))) denied()
    return {
      entries: await db.query(
        `SELECT v.id,v.business_date::text AS date,v.kind,e.item,e.amount::text,d.name AS department,p.name AS project,
      dr.name AS debit,cr.name AS credit FROM finance_vouchers v JOIN finance_entries e ON e.voucher_id=v.id JOIN departments d ON d.id=e.department_id
      LEFT JOIN crm_projects p ON p.id=e.project_id JOIN finance_subjects dr ON dr.code=e.debit JOIN finance_subjects cr ON cr.code=e.credit
      WHERE v.claim_id=$1 ORDER BY v.business_date,v.id,e.item`,
        [c.id]
      )
    }
  })
  api.get('/bank-accounts/:id', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const b = await bank(db, who, requestId(req))
    const payments = await db.query(
      `SELECT p.id,p.incoming,p.source_id AS "transferId",p.claim_id AS "claimId",p.invoice_id AS "invoiceId",v.business_date::text AS date,p.amount::text,m.line_id AS "lineId" FROM finance_payments p JOIN finance_vouchers v ON v.id=p.voucher_id
      LEFT JOIN finance_matches m ON m.payment_id=p.id AND m.undone_at IS NULL WHERE p.account_id=$1 ORDER BY date DESC,p.id DESC`,
      [b.id]
    )
    const lines = await db.query(
      `SELECT l.id,l.direction,l.bank_date::text AS date,l.reference,l.amount::text,m.payment_id AS "paymentId" FROM finance_bank_lines l LEFT JOIN finance_matches m ON m.line_id=l.id AND m.undone_at IS NULL WHERE l.account_id=$1 ORDER BY date DESC,l.id DESC`,
      [b.id]
    )
    const history = await db.query(
      `SELECT l.reference,m.payment_id AS "paymentId",m.matched_by AS actor,m.matched_at AS matched,m.undone_at AS undone,m.undone_by AS "undoneBy",m.reason FROM finance_matches m JOIN finance_bank_lines l ON l.id=m.line_id WHERE l.account_id=$1 ORDER BY m.id DESC`,
      [b.id]
    )
    return {
      account: b,
      canTransfer:await bankRights(db,who,b,'bank.transfer'),
      transferDepartments:await bankRights(db,who,b,'bank.transfer')?await db.query('SELECT id,name FROM departments WHERE company_id=$1 AND (cardinality($2::int[])=0 OR id=ANY($2::int[])) ORDER BY name',[b.company_id,b.departments]):[],
      canReconcile: await bankRights(db, who, b, 'bank.reconcile'),
      payments,
      lines,
      history
    }
  })
  for (const action of ['preview', 'import', 'match', 'unmatch'] as const) {
    api.post('/bank-accounts/:id/' + action, scoped, async (req) => {
      const who = identify(req),
        actor = operator(who),
        id = requestId(req)
      return db.transaction(async (tx) => {
        const b = await bank(tx, who, id, true)
        if (!(await bankRights(tx, who, b, 'bank.reconcile'))) denied()
        if (action === 'import' || action === 'preview') {
          const f = statement.parse(req.body)
          const apply = async () => {
            if (b.version !== f.version) conflict('帳戶已更新，請重新載入')
            const seen = new Set<string>(),
              rows = []
            for (const l of f.lines) {
              if (l.date < b.opened || seen.has(l.reference))
                invalid('銀行日期早於期初或批次內序號重複')
              seen.add(l.reference)
              const [old] = await tx.query<{ amount: string; date: string; direction: string }>(
                'SELECT direction,amount::text,bank_date::text AS date FROM finance_bank_lines WHERE account_id=$1 AND reference=$2',
                [id, l.reference]
              )
              if (
                old &&
                (old.direction !== l.direction ||
                  old.date !== l.date ||
                  cents(old.amount) !== cents(l.amount))
              )
                conflict('相同銀行序號已有不同內容')
              if (!old && action === 'import')
                await tx.query(
                  'INSERT INTO finance_bank_lines(account_id,reference,bank_date,amount,imported_by,direction) VALUES($1,$2,$3,$4,$5,$6)',
                  [id, l.reference, l.date, l.amount, actor, l.direction]
                )
              rows.push({ ...l, duplicate: !!old })
            }
            if (action === 'import' && rows.some((l) => !l.duplicate))
              await tx.query('UPDATE finance_accounts SET version=version+1 WHERE id=$1', [id])
            return { rows }
          }
          return action === 'preview' ? apply() : command(tx, req, actor, f, apply)
        }
        const f = z
          .object({
            version: idSchema,
            lineId: idSchema,
            paymentId: idSchema,
            reason: z.string().trim().max(500).default('')
          })
          .parse(req.body)
        return command(tx, req, actor, f, async () => {
          if (b.version !== f.version) conflict('帳戶已更新，請重新載入')
          const [pair] = await tx.query<{ difference: string }>(
            `SELECT (l.amount-p.amount)::text AS difference FROM finance_bank_lines l JOIN finance_payments p ON p.account_id=l.account_id WHERE (l.direction=\'in\')=p.incoming AND l.account_id=$1 AND l.id=$2 AND p.id=$3`,
            [id, f.lineId, f.paymentId]
          )
          if (!pair) invalid('請選擇同帳戶且收支方向一致的交易')
          if (action === 'match') {
            if (Number(pair.difference) !== 0)
              invalid('配對差額 ' + pair.difference + '，請核對金額')
            const used = await tx.query(
              'SELECT 1 FROM finance_matches WHERE undone_at IS NULL AND (line_id=$1 OR payment_id=$2)',
              [f.lineId, f.paymentId]
            )
            if (used.length) conflict('交易已配對')
            await tx.query(
              'INSERT INTO finance_matches(line_id,payment_id,matched_by) VALUES($1,$2,$3)',
              [f.lineId, f.paymentId, actor]
            )
          } else {
            if (!f.reason) invalid('請填寫解除原因')
            const removed = await tx.query(
              'UPDATE finance_matches SET undone_at=now(),undone_by=$3,reason=$4 WHERE line_id=$1 AND payment_id=$2 AND undone_at IS NULL RETURNING id',
              [f.lineId, f.paymentId, actor, f.reason]
            )
            if (!removed.length) conflict('配對已變更')
          }
          await tx.query('UPDATE finance_accounts SET version=version+1 WHERE id=$1', [id])
          return { ok: true }
        })
      })
    })
  }
}
