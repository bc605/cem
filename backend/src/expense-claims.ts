import type { FastifyInstance, FastifyRequest } from 'fastify'
import { spawn } from 'node:child_process'
import { z } from 'zod'
import { ApiError } from './errors.js'
import type { Database, SqlExecutor } from './db.js'
import { actor, isAdmin, type ResolveActor, type FinanceActor, covers, grants, idSchema, paging, scoped } from './finance-scope.js'
import { proofInput } from './leave-proof.js'

const amount = z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/)
const cents = (s: string) => {
  const [whole, part = ''] = s.split('.')
  return Number(whole) * 100 + Number(part.padEnd(2, '0'))
}
const line = z.object({
  category: z.string().trim().max(100),
  summary: z.string().trim().max(500),
  amount,
  allocations: z
    .array(z.object({ departmentId: idSchema, projectId: idSchema.nullable(), amount }))
    .max(50)
})
const form = z.object({
  expenseDate: z.iso.date(),
  paymentType: z.enum(['advance', 'company']),
  payee: z.string().trim().max(120),
  currency: z.string().regex(/^[A-Z]{3}$/),
  lines: z.array(line).max(50),
  evidenceIds: z.array(idSchema).max(20)
})
type Form = z.infer<typeof form>
type Claim = {
  id: number
  company_id: number
  department_id: number
  employee_id: string
  version: number
  status: string
  content: Form
}
const claimId = (req: FastifyRequest) => idSchema.parse((req.params as { id: string }).id)
const editable = (status: string) => ['draft', 'returned', 'withdrawn'].includes(status)
function conflict() {
  throw new ApiError(409, '單據版本或狀態已變更，請重新開啟')
}
function invalid(message: string): never {
  throw new ApiError(422, message)
}
function absent(): never {
  throw new ApiError(404, '找不到此請款單或憑證')
}
export function departments(c: Claim) {
  return [
    ...new Set([
      c.department_id,
      ...c.content.lines.flatMap((l) => l.allocations.map((a) => a.departmentId))
    ])
  ]
}
export async function allowed(tx: SqlExecutor, who: FinanceActor, c: Claim, key: string) {
  const rows = await grants(tx, who, key)
  return departments(c).every((d) => covers(rows, c.company_id, d))
}
export async function getClaim(tx: SqlExecutor, who: FinanceActor, id: number, lock = false) {
  const [c] = await tx.query<Claim>(
    'SELECT * FROM expense_claims WHERE id=$1' + (lock ? ' FOR UPDATE' : ''),
    [id]
  )
  if (
    !c ||
    (c.employee_id !== who &&
      (c.status === 'draft' || !(await allowed(tx, who, c, 'expense.view'))))
  )
    absent()
  return c
}
async function isApplicant(tx: SqlExecutor, who: FinanceActor, c: Claim) {
  if (!isAdmin(who)) return c.employee_id === who
  return (await tx.query("SELECT 1 FROM admin_accounts WHERE id=$1 AND employee_id=$2", [who.id,c.employee_id])).length > 0
}
function assertEditor(c: Claim, who: FinanceActor, version: number) {
  if (c.employee_id !== who) throw new ApiError(403, '僅申請人可編輯')
  if (!editable(c.status) || c.version !== version) conflict()
}
async function validate(tx: SqlExecutor, c: Claim, f: Form, complete: boolean) {
  if (complete && (!f.payee || !f.lines.length || !f.evidenceIds.length))
    invalid('送審需填寫收款對象、費用明細並上傳憑證')
  if (f.evidenceIds.length) {
    const docs = await tx.query(
      'SELECT id FROM expense_evidence WHERE claim_id=$1 AND id=ANY($2::int[])',
      [c.id, f.evidenceIds]
    )
    if (docs.length !== f.evidenceIds.length) invalid('憑證重複或不屬於此單')
  }
  const deptIds = [...new Set(f.lines.flatMap((l) => l.allocations.map((a) => a.departmentId)))]
  const allocationRights = await grants(tx, c.employee_id, 'expense.allocate')
  if (deptIds.some((id) => id !== c.department_id && !covers(allocationRights, c.company_id, id)))
    throw new ApiError(403, '缺少跨部門分攤權限')
  const depts = await tx.query<{ id: number; name: string }>(
    "SELECT id,name FROM departments WHERE company_id=$1 AND id=ANY($2::int[]) AND status='active' FOR SHARE",
    [c.company_id, deptIds]
  )
  if (depts.length !== deptIds.length) invalid('分攤部門須屬於申請公司並且啟用')
  const projectIds = [
    ...new Set(
      f.lines.flatMap((l) => l.allocations.flatMap((a) => (a.projectId ? [a.projectId] : [])))
    )
  ]
  const projects = await tx.query<{ id: number; name: string; department_id: number }>(
    'SELECT id,name,department_id FROM crm_projects WHERE company_id=$1 AND active AND id=ANY($2::int[]) FOR SHARE',
    [c.company_id, projectIds]
  )
  if (projects.length !== projectIds.length) invalid('分攤專案已停用或不屬於此公司')
  for (const l of f.lines) {
    if (
      complete &&
      (!l.category ||
        !l.summary ||
        !cents(l.amount) ||
        !l.allocations.length ||
        l.allocations.some((a) => !cents(a.amount)) ||
        l.allocations.reduce((s, a) => s + cents(a.amount), 0) !== cents(l.amount))
    )
      invalid('每筆明細需有類別、摘要及正金額，且分攤合計須等於明細金額')
    for (const a of l.allocations)
      if (
        a.projectId &&
        !projects.some((p) => p.id === a.projectId && p.department_id === a.departmentId)
      )
        invalid('專案與分攤部門不符')
  }
  return {
    ...f,
    lines: f.lines.map((l) => ({
      ...l,
      allocations: l.allocations.map((a) => ({
        ...a,
        departmentName: depts.find((d) => d.id === a.departmentId)?.name,
        projectName: projects.find((p) => p.id === a.projectId)?.name ?? ''
      }))
    }))
  }
}
async function history(tx: SqlExecutor, c: Claim, who: FinanceActor, action: string, reason = '') {
  await tx.query(
    'INSERT INTO expense_history(claim_id,version,actor,action,status,reason,snapshot,admin_actor_id,admin_login) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)',
    [c.id, c.version, isAdmin(who) ? null : who, action, c.status, reason, JSON.stringify(c.content), isAdmin(who) ? who.id : null, isAdmin(who) ? who.login : null]
  )
}
export async function scan(bytes: Buffer) {
  if (
    process.env.APP_ENV === 'test' ||
    (process.env.APP_ENV === 'development' && !process.env.CRM_SCAN_COMMAND)
  )
    return
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(
      process.env.CRM_SCAN_COMMAND || 'clamdscan',
      ['--stream', '--no-summary', '-'],
      { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 30000 }
    )
    const unavailable = () => reject(new ApiError(503, '憑證掃描暫時無法使用，請稍後重試'))
    proc.on('error', unavailable)
    proc.stdin.on('error', unavailable)
    proc.on('close', (code) =>
      code === 0
        ? resolve()
        : code === 1
          ? reject(new ApiError(422, '憑證未通過掃描'))
          : unavailable()
    )
    proc.stdin.end(bytes)
  })
}
export function registerClaims(api: FastifyInstance, db: Database, identify: ResolveActor = actor) {
  const path = '/expense-claims'
  api.post(path, scoped, async (req, reply) => {
    const who = identify(req),
      f = form.parse(req.body)
    return db.transaction(async (tx) => {
      if (typeof who !== 'string') throw new ApiError(403, '請從員工前台建立報銷')
      const [c] = await tx.query<Claim>(
        'INSERT INTO expense_claims(employee_id,company_id,department_id,expense_date,content) SELECT id,company_id,department_id,$2,$3::jsonb FROM employees WHERE id=$1 RETURNING *',
        [who, f.expenseDate, JSON.stringify(f)]
      )
      c!.content = await validate(tx, c!, f, false)
      await tx.query('UPDATE expense_claims SET content=$2::jsonb WHERE id=$1', [
        c!.id,
        JSON.stringify(c!.content)
      ])
      await history(tx, c!, who, 'create')
      reply.code(201)
      return { id: c!.id, version: 1, status: 'draft' }
    })
  })
  api.get(path, scoped, async (req) => {
    const who = identify(req),
      q = paging
        .extend({
          view: z.enum(['mine', 'finance']).default('mine'),
          status: z.enum(['draft', 'submitted', 'returned', 'approved', 'withdrawn']).optional(),
          departmentId: idSchema.optional(),
          companyId: idSchema.optional(),
          from: z.iso.date().optional(),
          to: z.iso.date().optional()
        })
        .parse(req.query)
    if (typeof who !== 'string' && q.view === 'mine') throw new ApiError(403, '請從員工前台查詢個人報銷')
    if (q.from && q.to && q.from > q.to) invalid('起日應早於或等於迄日')
    const ranges = await grants(db, who, 'expense.view')
    if (q.view === 'finance' && !ranges.length) throw new ApiError(403, '缺少財務查閱權限')
    const condition =
      q.view === 'mine'
        ? 'c.employee_id=$1'
        : `c.status<>'draft' AND NOT EXISTS (
            SELECT 1 FROM (SELECT c.department_id AS dept UNION
              SELECT (a->>'departmentId')::int FROM jsonb_array_elements(c.content->'lines') l,
                jsonb_array_elements(l->'allocations') a) involved
            WHERE NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) g(company_id int,department_id int)
              WHERE g.company_id=c.company_id AND (g.department_id IS NULL OR g.department_id=involved.dept)))`
    const where =
      ' FROM expense_claims c LEFT JOIN finance_claim_state fs ON fs.claim_id=c.id JOIN employees e ON e.id=c.employee_id WHERE ' +
      condition +
      ' AND ($2::text IS NULL OR c.status=$2) AND ($3::int IS NULL OR c.department_id=$3) AND ($4::int IS NULL OR c.company_id=$4) AND ($5::date IS NULL OR c.expense_date >= $5) AND ($6::date IS NULL OR c.expense_date <= $6)'
    const values = [
      q.view === 'mine' ? who : JSON.stringify(ranges),
      q.status ?? null,
      q.departmentId ?? null,
      q.companyId ?? null,
      q.from ?? null,
      q.to ?? null
    ]
    const [count] = await db.query<{ n: number }>('SELECT count(*)::int AS n' + where, values)
    const items = await db.query(
      "SELECT c.id,c.version,c.status,coalesce(fs.posting,'unposted') AS \"postingStatus\",coalesce(fs.settlement,'unpaid') AS \"settlementStatus\",c.expense_date::text AS date,e.name,c.content->>'currency' AS currency,(SELECT coalesce(sum((l->>'amount')::numeric),0)::text FROM jsonb_array_elements(c.content->'lines') l) AS amount" +
        where +
        ' ORDER BY c.expense_date DESC,c.id DESC LIMIT $7 OFFSET $8',
      [...values, q.pageSize, (q.page - 1) * q.pageSize]
    )
    return { items, page: q.page, pageSize: q.pageSize, total: count!.n }
  })
  api.get(path + '/:id', scoped, async (req) => {
    const who = identify(req),
      c = await getClaim(db, who, claimId(req))
    const events = await db.query<{ snapshot: Form; version: number }>(
      'SELECT version,status,action,coalesce(admin_login,actor,\'管理後台\') AS actor,reason,occurred_at,snapshot FROM expense_history WHERE claim_id=$1 ORDER BY version DESC',
      [c.id]
    )
    const visible = [] as typeof events
    const view = await grants(db, who, 'expense.view')
    for (const event of events)
      if (
        c.employee_id === who ||
        departments({ ...c, content: event.snapshot }).every((d) => covers(view, c.company_id, d))
      )
        visible.push(event)
    const ids = [
      ...new Set([...visible.flatMap((e) => e.snapshot.evidenceIds), ...c.content.evidenceIds])
    ]
    const evidence = await db.query(
      'SELECT id,filename AS name FROM expense_evidence WHERE claim_id=$1 AND id=ANY($2::int[]) ORDER BY id',
      [c.id, ids]
    )
    return {
      ...c,
      ...((await db.query('SELECT posting AS "postingStatus",settlement AS "settlementStatus",outstanding::text AS outstanding FROM finance_claim_state WHERE claim_id=$1',[c.id]))[0] ?? {postingStatus:'unposted',settlementStatus:'unpaid'}),
      canPost: c.status==='approved' && await allowed(db,who,c,'finance.post'),
      canPay: c.status==='approved' && await allowed(db,who,c,'finance.pay'),
      history: visible,
      evidence,
      canReadEvidence: c.employee_id === who || (await allowed(db, who, c, 'attachments.read')),
      canApprove: !(await isApplicant(db, who, c)) && (await allowed(db, who, c, 'expense.approve')),
      canReturn: !(await isApplicant(db, who, c)) && (await allowed(db, who, c, 'expense.return'))
    }
  })
  api.patch(path + '/:id', scoped, async (req) => {
    const who = identify(req),
      f = form.extend({ version: idSchema }).parse(req.body)
    return db.transaction(async (tx) => {
      const c = await getClaim(tx, who, claimId(req), true)
      assertEditor(c, who, f.version)
      const content = await validate(tx, c, form.parse(f), false)
      const [saved] = await tx.query<Claim>(
        'UPDATE expense_claims SET content=$2::jsonb,expense_date=$3,version=version+1 WHERE id=$1 RETURNING *',
        [c.id, JSON.stringify(content), f.expenseDate]
      )
      await history(tx, saved!, who, 'edit')
      return { id: c.id, version: saved!.version, status: c.status }
    })
  })
  api.post(path + '/:id/evidence', { ...scoped, bodyLimit: 7100000 }, async (req) => {
    const who = identify(req),
      id = claimId(req),
      p = proofInput.extend({ version: idSchema }).parse(req.body)
    const initial = await getClaim(db, who, id)
    assertEditor(initial, who, p.version)
    const bytes = Buffer.from(p.data, 'base64')
    const type =
      bytes.subarray(0, 5).toString() === '%PDF-'
        ? 'application/pdf'
        : bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
          ? 'image/png'
          : bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
            ? 'image/jpeg'
            : ''
    if (!type || bytes.length > 5242880 || bytes.toString('base64') !== p.data)
      invalid('請選擇 5 MB 以內的 PDF、PNG 或 JPEG')
    await scan(bytes)
    return db.transaction(async (tx) => {
      const c = await getClaim(tx, who, id, true)
      assertEditor(c, who, p.version)
      if (c.content.evidenceIds.length >= 20) invalid('每張單最多 20 份憑證')
      const [file] = await tx.query<{ id: number }>(
        "INSERT INTO expense_evidence(claim_id,filename,media_type,content) VALUES($1,$2,$3,decode($4,'base64')) RETURNING id",
        [id, p.name, type, p.data]
      )
      c.content.evidenceIds.push(file!.id)
      const [saved] = await tx.query<Claim>(
        'UPDATE expense_claims SET content=$2,version=version+1 WHERE id=$1 RETURNING *',
        [id, JSON.stringify(c.content)]
      )
      await history(tx, saved!, who, 'upload')
      return { id: file!.id, version: saved!.version, name: p.name }
    })
  })
  api.get(path + '/:id/evidence/:fileId', scoped, async (req, reply) => {
    const who = identify(req),
      c = await getClaim(db, who, claimId(req)),
      id = idSchema.parse((req.params as { fileId: string }).fileId)
    if (c.employee_id !== who) {
      if (!(await allowed(db, who, c, 'attachments.read'))) absent()
      const view = await grants(db, who, 'expense.view'),
        read = await grants(db, who, 'attachments.read')
      const revisions = await db.query<{ snapshot: Form }>(
        'SELECT snapshot FROM expense_history WHERE claim_id=$1',
        [c.id]
      )
      if (
        !revisions.some(
          (r) =>
            r.snapshot.evidenceIds.includes(id) &&
            departments({ ...c, content: r.snapshot }).every(
              (d) => covers(view, c.company_id, d) && covers(read, c.company_id, d)
            )
        )
      )
        absent()
    }
    const [f] = await db.query<{ filename: string; media_type: string; content: Uint8Array }>(
      'SELECT filename,media_type,content FROM expense_evidence WHERE claim_id=$1 AND id=$2',
      [c.id, id]
    )
    if (!f) absent()
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header(
        'Content-Disposition',
        "attachment; filename*=UTF-8''" + encodeURIComponent(f.filename)
      )
      .type(f.media_type)
      .send(Buffer.from(f.content))
  })
  api.post(path + '/:id/actions/:action', scoped, async (req) => {
    const who = identify(req),
      id = claimId(req),
      action = z
        .enum(['submit', 'withdraw', 'return', 'approve'])
        .parse((req.params as { action: string }).action)
    const { version, reason } = z
      .object({ version: idSchema, reason: z.string().trim().max(1000).default('') })
      .parse(req.body)
    const key =
      action === 'submit' ? z.string().min(1).max(160).parse(req.headers['idempotency-key']) : ''
    return db.transaction(async (tx) => {
      const c = await getClaim(tx, who, id, true)
      if (action === 'submit') {
        if (who !== c.employee_id) throw new ApiError(403, '僅申請人可送件')
        const [prior] = await tx.query(
          `SELECT s.*,h.reason FROM expense_submissions s JOIN expense_history h
           ON h.claim_id=s.claim_id AND h.version=s.input_version+1
           WHERE s.actor=$1 AND s.retry_key=$2`,
          [who, key]
        )
        if (prior) {
          if (prior.claim_id !== id || prior.input_version !== version || prior.reason !== reason) conflict()
          return prior.result
        }
      }
      if (c.version !== version) conflict()
      let status: string
      if (action === 'submit') {
        assertEditor(c, who, version)
        await validate(tx, c, c.content, true)
        status = 'submitted'
      } else {
        if (c.status !== 'submitted') conflict()
        if (action === 'withdraw') {
          if (c.employee_id !== who) throw new ApiError(403, '僅申請人可撤回')
          status = 'withdrawn'
        } else {
          if ((await isApplicant(tx, who, c)) || !(await allowed(tx, who, c, 'expense.' + action)))
            throw new ApiError(403, '缺少此單的審核權限或為本人申請')
          if (action === 'return' && !reason) invalid('請填寫退回原因')
          if (action === 'approve') await validate(tx, c, c.content, true)
          status = action === 'return' ? 'returned' : 'approved'
        }
      }
      const [saved] = await tx.query<Claim>(
        'UPDATE expense_claims SET status=$2,version=version+1 WHERE id=$1 RETURNING *',
        [id, status]
      )
      await history(tx, saved!, who, action, reason)
      const result = {
        id,
        version: saved!.version,
        status,
        postingStatus: 'unposted',
        settlementStatus: 'unpaid'
      }
      if (key)
        await tx.query('INSERT INTO expense_submissions VALUES($1,$2,$3,$4,$5::jsonb)', [
          who,
          key,
          id,
          version,
          JSON.stringify(result)
        ])
      return result
    })
  })
}
