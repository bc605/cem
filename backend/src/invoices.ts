import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError } from './errors.js'
import type { Database, SqlExecutor } from './db.js'
import {
  covers,
  grants,
  idSchema,
  paging,
  scoped,
  type FinanceActor,
  type ResolveActor
} from './finance-scope.js'
import {
  bank,
  byDate,
  cents,
  command,
  conflict,
  decimal,
  denied,
  invalid,
  openPeriod,
  operator,
  positive,
  requestId
} from './settlement.js'

const draft = z
  .object({
    departmentId: idSchema,
    customerId: idSchema,
    templateId: idSchema,
    accountId: idSchema.nullable().default(null),
    billingName: z.string().trim().min(1).max(180),
    currency: z.string().regex(/^[A-Z]{3}$/),
    start: z.iso.date(),
    end: z.iso.date(),
    instructions: z.string().trim().min(1).max(500),
    lines: z
      .array(
        z.object({
          description: z.string().trim().min(1).max(180),
          unitPrice: positive,
          quantity: z
            .string()
            .regex(/^(0|[1-9]\d{0,7})(\.\d{1,2})?$/)
            .refine((q) => Number(q) > 0)
        })
      )
      .min(1)
      .max(50)
  })
  .refine((f) => f.end >= f.start, '迄日不可早於起日')
type Invoice = {
  id: number
  department_id: number
  company_id: number
  version: number
  total: string
  outstanding: string | null
  content: z.infer<typeof draft>
  posted: string | null
}
const source = ` FROM client_invoices i JOIN departments d ON d.id=i.department_id
 LEFT JOIN finance_receivables r ON r.invoice_id=i.id LEFT JOIN finance_vouchers v ON v.id=r.voucher_id `
const columns =
  'i.id,i.version,i.department_id,d.company_id,i.total::text,r.outstanding::text,v.business_date::text AS posted'
async function permittedDepartments(db: SqlExecutor, who: FinanceActor) {
  const view = await grants(db, who, 'invoice.view')
  if (!view.length) denied()
  const depts = await db.query<{ id: number; company_id: number; name: string; company: string }>(
    'SELECT d.id,d.name,d.company_id,c.name AS company FROM departments d JOIN companies c ON c.id=d.company_id WHERE c.id=ANY($1::int[]) ORDER BY c.name,d.name',
    [view.map((g) => g.company_id)]
  )
  return depts.filter((d) => covers(view, d.company_id, d.id))
}
async function get(db: SqlExecutor, who: FinanceActor, id: number, lock = false) {
  const [row] = await db.query<Invoice>(
    'SELECT ' +
      columns +
      ',i.content' +
      source +
      'WHERE i.id=$1' +
      (lock ? ' FOR UPDATE OF i' : ''),
    [id]
  )
  if (!row || !covers(await grants(db, who, 'invoice.view'), row.company_id, row.department_id))
    throw new ApiError(404, '找不到對客請款單')
  return row
}
export function registerInvoices(api: FastifyInstance, db: Database, identify: ResolveActor) {
  api.get('/invoice-options', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const departments = await permittedDepartments(db, who),
      edit = await grants(db, who, 'invoice.edit')
    const customers = await db.query(
      'SELECT id,company_id,name,billing_name FROM crm_customers WHERE active AND company_id=ANY($1::int[]) ORDER BY name',
      [departments.map((d) => d.company_id)]
    )
    const templates = await db.query(
      'SELECT DISTINCT ON(name) id,name,title,version FROM client_invoice_templates ORDER BY name,version DESC'
    )
    const viewBank = await grants(db, who, 'bank.view')
    const candidates = await db.query<{
      id: number
      name: string
      company_id: number
      currency: string
      departments: number[]
    }>(
      'SELECT b.id,b.name,b.company_id,b.currency,ARRAY(SELECT department_id FROM finance_account_departments a WHERE a.account_id=b.id) AS departments FROM finance_accounts b WHERE b.company_id=ANY($1::int[]) ORDER BY b.name',
      [departments.map((d) => d.company_id)]
    )
    const accounts = candidates.filter((b) =>
      (b.departments.length ? b.departments : [null]).every((d) =>
        covers(viewBank, b.company_id, d)
      )
    )
    return {
      accounts,
      departments: departments.map((d) => ({ ...d, editable: covers(edit, d.company_id, d.id) })),
      customers,
      templates
    }
  })
  api.get('/billing-forms', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const { page, pageSize } = paging.parse(req.query)
    const ids = (await permittedDepartments(db, who)).map((d) => d.id)
    const where = 'WHERE i.department_id=ANY($1::int[])'
    const [count] = await db.query('SELECT count(*)::int AS total' + source + where, [ids])
    const items = await db.query(
      'SELECT ' +
        columns +
        ",i.content->>'billingName' AS customer,i.content->>'currency' AS currency,d.name AS department" +
        source +
        where +
        ' ORDER BY i.id DESC LIMIT $2 OFFSET $3',
      [ids, pageSize, (page - 1) * pageSize]
    )
    return { items, total: count!.total }
  })
  api.get('/billing-forms/:id/preview', scoped, async req=>{
    const who=identify(req);operator(who)
    const row=await get(db,who,requestId(req));return {id:row.id,total:row.total,version:row.version,content:row.content}
  })
  api.get('/billing-forms/:id', scoped, async (req) => {
    const who = identify(req)
    operator(who)
    const row = await get(db, who, requestId(req))
    const rights = await Promise.all(
      ['invoice.edit', 'invoice.post', 'invoice.receive'].map(async (key) =>
        covers(await grants(db, who, key), row.company_id, row.department_id)
      )
    )
    const receipts = await db.query(
      'SELECT p.id,v.business_date::text AS date,p.amount::text,b.name AS account FROM finance_payments p JOIN finance_vouchers v ON v.id=p.voucher_id JOIN finance_accounts b ON b.id=p.account_id WHERE p.invoice_id=$1 ORDER BY v.business_date,p.id',
      [row.id]
    )
    return { ...row, receipts, canEdit: rights[0], canPost: rights[1], canReceive: rights[2] }
  })
  for (const create of [true, false]) {
    api.post(create ? '/billing-forms' : '/billing-forms/:id/save', scoped, async (req) => {
      const who = identify(req),
        actor = operator(who),
        form = draft.parse(req.body)
      const version = create ? undefined : byDate.pick({ version: true }).parse(req.body).version
      return db.transaction(async (tx) => {
        const old = create ? null : await get(tx, who, requestId(req), true)
        const [dept] = await tx.query<{ company_id: number; company: string; name: string }>(
          'SELECT d.company_id,c.name AS company,d.name FROM departments d JOIN companies c ON c.id=d.company_id WHERE d.id=$1',
          [form.departmentId]
        )
        if (!dept || (old && old.department_id !== form.departmentId)) invalid('請確認開單部門')
        for (const key of ['invoice.view', 'invoice.edit'])
          if (!covers(await grants(tx, who, key), dept.company_id, form.departmentId)) denied()
        return command(tx, req, actor, { ...form, version }, async () => {
          if (old && (old.posted || old.version !== version)) conflict('單據已過帳或已更新')
          const [customer] = await tx.query(
            'SELECT name FROM crm_customers WHERE id=$1 AND company_id=$2 AND active FOR SHARE',
            [form.customerId, dept.company_id]
          )
          const [template] = await tx.query(
            'SELECT title,name,version FROM client_invoice_templates WHERE id=$1',
            [form.templateId]
          )
          if (!customer || !template) invalid('請確認客戶及模板')
          let sum = 0n
          const lines = form.lines.map((l) => {
            const extended = (cents(l.unitPrice) * cents(l.quantity) + 50n) / 100n
            if (!extended) invalid('品項金額須大於零')
            sum += extended
            return { ...l, amount: decimal(extended) }
          })
          if (sum > 999999999999999999n) invalid('單據金額超過上限')
          const target = form.accountId ? await bank(tx, who, form.accountId) : null
          if (
            target &&
            (target.company_id !== dept.company_id ||
              target.currency !== form.currency ||
              (target.departments.length && !target.departments.includes(form.departmentId)))
          )
            invalid('收款帳戶與單據部門或幣別不符')
          const content = {
            ...form,
            lines,
            template,
            accountName: target?.name ?? null,
            company: dept.company,
            department: dept.name
          }
          const values = [
            form.departmentId,
            form.customerId,
            form.templateId,
            JSON.stringify(content),
            decimal(sum),
            actor
          ]
          const [result] = await tx.query(
            create
              ? 'INSERT INTO client_invoices(department_id,customer_id,template_id,content,total,modified_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,version'
              : 'UPDATE client_invoices SET department_id=$1,customer_id=$2,template_id=$3,content=$4,total=$5,modified_by=$6,version=version+1,modified_at=now() WHERE id=$7 RETURNING id,version',
            create ? values : [...values, old!.id]
          )
          return result!
        })
      })
    })
  }
  for (const action of ['post', 'receive'] as const) {
    api.post('/billing-forms/:id/' + (action==='post'?'create-receivable':action), scoped, async (req) => {
      const who = identify(req),
        actor = operator(who),
        id = requestId(req)
      const f =
        action === 'receive'
          ? byDate.extend({ accountId: idSchema, amount: positive }).parse(req.body)
          : byDate.parse(req.body)
      return db.transaction(async (tx) => {
        const row = await get(tx, who, id, true)
        if (!covers(await grants(tx, who, 'invoice.' + action), row.company_id, row.department_id))
          denied()
        const receive =
          'amount' in f ? (f as typeof f & { amount: string; accountId: number }) : null
        const b = receive ? await bank(tx, who, receive.accountId, true) : null
        if (
          b &&
          (b.company_id !== row.company_id ||
            b.currency !== row.content.currency ||
            (b.departments.length && !b.departments.includes(row.department_id)))
        )
          denied()
        return command(tx, req, actor, f, async () => {
          if (row.version !== f.version) conflict('版本已變更，請重新開啟單據')
          if (!receive && row.posted) conflict('已建立應收')
          if (
            receive &&
            (!row.posted ||
              f.date < row.posted ||
              f.date < b!.opened ||
              cents(receive.amount) > cents(row.outstanding!))
          )
            invalid('請確認收款日與未收餘額')
          await openPeriod(tx, row.company_id, f.date)
          const [debit, credit] = receive ? ['bank', 'receivable'] : ['receivable', 'revenue']
          const subjects = await tx.query(
            'SELECT code FROM finance_subjects WHERE active AND code=ANY($1::text[]) FOR SHARE',
            [[debit, credit]]
          )
          if (subjects.length !== 2) invalid('傳票科目未啟用')
          const amount = receive?.amount ?? row.total
          const [v] = await tx.query(
            'INSERT INTO finance_vouchers(invoice_id,kind,business_date,actor) VALUES($1,$2,$3,$4) RETURNING id',
            [id, receive ? 'receipt' : 'receivable', f.date, actor]
          )
          await tx.query(
            'INSERT INTO finance_entries(voucher_id,item,debit,credit,amount,department_id) VALUES($1,0,$2,$3,$4,$5)',
            [v!.id, debit, credit, amount, row.department_id]
          )
          if (receive) {
            await tx.query(
              'INSERT INTO finance_payments(account_id,invoice_id,voucher_id,amount,incoming) VALUES($1,$2,$3,$4,true)',
              [b!.id, id, v!.id, amount]
            )
            await tx.query(
              'UPDATE finance_receivables SET outstanding=outstanding-$2 WHERE invoice_id=$1',
              [id, amount]
            )
            await tx.query('UPDATE finance_accounts SET version=version+1 WHERE id=$1', [b!.id])
          } else
            await tx.query(
              'INSERT INTO finance_receivables(invoice_id,voucher_id,original,outstanding) VALUES($1,$2,$3,$3)',
              [id, v!.id, amount]
            )
          await tx.query('UPDATE client_invoices SET version=version+1 WHERE id=$1', [id])
          return { id, version: row.version + 1 }
        })
      })
    })
  }
}
