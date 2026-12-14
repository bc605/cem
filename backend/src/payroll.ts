import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import { ApiError, sendError } from './errors.js'
import { scope,bindAdminPayroll } from './access-policy.js'
import { principal } from './security.js'
import { taipeiDate } from './probation.js'
import {
  adjacentMonth,
  adjustment,
  calculate,
  monthSchema,
  fingerprint,
  type PayrollResult
} from './payroll-calc.js'
import { sections } from './payroll-sheet.js'
import { publicationDate, publishedSlips } from './payslips.js'
import { yuantaFile, type TransferRow } from './yuanta.js'

const selection = z
  .array(z.object({ id: z.string().min(1).max(32), hash: z.string().length(64) }))
  .min(1)
  .max(2000)
  .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length, '工號重複')
type Line = {
  employee_id: string
  draft: PayrollResult
  fingerprint: string
  settled: PayrollResult | null
  settled_hash: string | null
  adjustments: unknown
  cash_paid_on: string | null
}
function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new ApiError(409, message)
}
function closed(month: string) {
  requireValue(month < taipeiDate().slice(0, 7), '薪期尚未結束')
}
async function lockPeriod(tx: SqlExecutor, month: string) {
  await tx.query('SELECT month FROM payroll_periods WHERE month=$1 FOR UPDATE', [month])
}
// Keep source edits from interleaving with the final calculation and its settlement/export.
async function lockSources(tx: SqlExecutor) {
  await tx.exec(
    'LOCK TABLE employees, departments, companies, teams, salary_versions, insurance_groups, audit_events, pending_employment_changes, attendance_assignments, attendance_settings, attendance_leave_entries, attendance_punches, attendance_holiday_calendars, employee_schedule_days IN SHARE MODE'
  )
}
async function lineFor(tx: SqlExecutor, month: string, id: string) {
  const [row] = await tx.query<Line>(
    'SELECT * FROM payroll_lines WHERE month=$1 AND employee_id=$2 FOR UPDATE',
    [month, id]
  )
  requireValue(row, '請先產生本期試算')
  return row
}
async function bankDetails(tx: SqlExecutor, id: string, date: string, nationalIdOverride?: string) {
  const [p] = await tx.query<{ nationalId: string; account: string; bank: string }>(
    `SELECT e.national_id AS "nationalId",c.details->>'account' AS account,c.details->>'bank' AS bank
    FROM employees e LEFT JOIN LATERAL (SELECT details FROM salary_versions WHERE employee_id=e.id AND starts<=$2 ORDER BY starts DESC LIMIT 1) c ON true WHERE e.id=$1`,
    [id, date]
  )
  if (p && nationalIdOverride !== undefined) p.nationalId = nationalIdOverride
  requireValue(
    p &&
      /元大/.test(p.bank) &&
      /^\d{14}$/.test(p.account) &&
      /^[A-Z][A-Z0-9]\d{8}$/i.test(p.nationalId),
    id + ' 請核對元大銀行、14 碼帳號及身分證號'
  )
  return p
}
async function refresh(
  tx: SqlExecutor,
  month: string,
  id: string,
  changes: unknown,
  skipInactive = false
) {
  const adj = adjustment.parse(changes)
  const { result, hash } = await calculate(tx, month, id, adj)
  if (
    skipInactive &&
    result.days === 0 &&
    !result.corrections.length &&
    !result.issues.includes('薪期內有尚未套用的人事異動')
  )
    return
  await tx.query(
    `INSERT INTO payroll_lines(month,employee_id,draft,fingerprint,adjustments) VALUES($1,$2,$3::jsonb,$4,$5::jsonb)
    ON CONFLICT(month,employee_id) DO UPDATE SET draft=excluded.draft,fingerprint=excluded.fingerprint,adjustments=excluded.adjustments`,
    [month, id, JSON.stringify(result), hash, JSON.stringify(adj)]
  )
}
export async function runPayroll(db: Database, month: string, automatic = false, employeeIds: string[] | null = null) {
  await db.transaction(async (tx) => {
    await tx.query('INSERT INTO payroll_periods(month) VALUES($1) ON CONFLICT DO NOTHING', [month])
    await lockPeriod(tx, month)
    if (
      automatic &&
      !(
        await tx.query(
          'UPDATE payroll_periods SET auto_generated=true WHERE month=$1 AND NOT auto_generated RETURNING month',
          [month]
        )
      ).length
    )
      return
    await lockSources(tx)
    const people = await tx.query<{ id: string; adjustments: unknown; settled: unknown }>(
      `SELECT e.id,l.adjustments,l.settled FROM employees e LEFT JOIN payroll_lines l ON l.employee_id=e.id AND l.month=$1
       WHERE (e.hire_date<($2||'-01')::date OR l.employee_id IS NOT NULL) AND ($3::text[] IS NULL OR e.id=ANY($3)) ORDER BY e.id`,
      [month, adjacentMonth(month, 1), employeeIds]
    )
    for (const p of people)
      if (!p.settled) await refresh(tx, month, p.id, p.adjustments ?? {}, p.adjustments == null)
  })
}
export async function scheduledPayroll(db: Database, asOf = taipeiDate()) {
  const last = adjacentMonth(asOf.slice(0, 7), -1)
  const [prev] = await db.query<{ month: string | null }>(
    'SELECT max(month) AS month FROM payroll_periods WHERE auto_generated AND month<=$1',
    [last]
  )
  for (
    let m = prev?.month ? adjacentMonth(prev.month, 1) : last;
    m <= last;
    m = adjacentMonth(m, 1)
  )
    await runPayroll(db, m, true)
}
export function registerPayroll(app: FastifyInstance, db: Database,adminId?:(req:FastifyRequest)=>number) {
  app.register(
    async (api) => {
      api.addHook('preHandler', async (req) => {
        if(adminId) await bindAdminPayroll(req,db,adminId(req))
        else principal(req)
      })
      if (!adminId) api.setErrorHandler((e, _req, reply) => sendError(reply, e))
      api.get('/layout', () => sections)
      api.get('/publication', async (req) => {
        const { month } = z.object({ month: monthSchema }).parse(req.query)
        const [row] = await db.query<{ day: number; defaultDay: number }>(
          'SELECT coalesce(p.release_day,s.release_day) AS day,s.release_day AS "defaultDay" FROM payslip_settings s LEFT JOIN payroll_periods p ON p.month=$1',
          [month]
        )
        return { ...row!, date: publicationDate(month, row!.day) }
      })
      api.post('/publication', async (req) => {
        const x = z
          .object({
            month: monthSchema,
            day: z.number().int().min(1).max(31),
            asDefault: z.boolean()
          })
          .parse(req.body)
        return db.transaction(async (tx) => {
          await tx.query('INSERT INTO payroll_periods(month) VALUES($1) ON CONFLICT DO NOTHING', [
            x.month
          ])
          await lockPeriod(tx, x.month)
          const [p] = await tx.query<{ release_day: number }>(
            'SELECT release_day FROM payroll_periods WHERE month=$1',
            [x.month]
          )
          if (
            x.day !== p!.release_day &&
            publicationDate(x.month, p!.release_day) <= taipeiDate()
          ) {
            const released = await tx.query(
              `SELECT 1 FROM payroll_lines l WHERE month=$1 AND settled IS NOT NULL
             AND ((settled->>'cash')::numeric=0 OR cash_paid_on<=$2)
             AND ((settled->>'transfer')::numeric=0 OR EXISTS(SELECT 1 FROM payroll_transfers t JOIN payroll_batches b ON b.id=t.batch_id WHERE t.month=l.month AND t.employee_id=l.employee_id AND t.status='paid' AND b.pay_date<=$2)) LIMIT 1`,
              [x.month, taipeiDate()]
            )
            requireValue(!released.length, '本期已有公開薪資單，請選擇其他薪期')
          }
          await tx.query('UPDATE payroll_periods SET release_day=$2 WHERE month=$1', [
            x.month,
            x.day
          ])
          if (x.asDefault) await tx.query('UPDATE payslip_settings SET release_day=$1', [x.day])
          return { ok: true }
        })
      })
      api.get('/employees/:id/slips', async (req) => {
        const { id } = z.object({ id: z.string().min(1) }).parse(req.params)
        return {
          currentMonth: adjacentMonth(taipeiDate().slice(0, 7), -1),
          slips: await publishedSlips(db, id, taipeiDate(),adminId?.(req))
        }
      })
      api.post('/cash-receipt', async (req) => {
        const x = z
          .object({ month: monthSchema, id: z.string(), hash: z.string(), date: z.iso.date() })
          .parse(req.body)
        requireValue(
          x.date <= taipeiDate() && x.date >= adjacentMonth(x.month, 1) + '-01',
          '請輸入薪期結束後已實際給付的日期'
        )
        return db.transaction(async (tx) => {
          await lockPeriod(tx, x.month)
          await lockSources(tx)
          const r = await lineFor(tx, x.month, x.id)
          requireValue(
            r.settled && r.settled.cash > 0 && !r.cash_paid_on && r.settled_hash === x.hash,
            '現金給付狀態已變更'
          )
          const actual = await calculate(tx, x.month, x.id, adjustment.parse(r.adjustments))
          requireValue(
            actual.hash === x.hash || (!r.settled.sheet && actual.legacyHash === x.hash),
            '來源已異動，請先核對'
          )
          await tx.query(
            'UPDATE payroll_lines SET cash_paid_on=$3,cash_paid_by=$4 WHERE month=$1 AND employee_id=$2',
            [x.month, x.id, x.date, principal(req).actor]
          )
          return { ok: true }
        })
      })
      api.get('/month', async (req) => {
        const { month, confirmed } = z.object({ month: monthSchema, confirmed:z.enum(['1','0']).optional() }).parse(req.query)
        return db.transaction(async (tx) => {
          const rows = await tx.query<Line>(
            'SELECT * FROM payroll_lines WHERE month=$1 AND (NOT $2::boolean OR settled IS NOT NULL) AND ($3::text[] IS NULL OR employee_id=ANY($3)) ORDER BY employee_id',
            [month,confirmed === '1',scope(req,'payroll.view')]
          )
          const transfers = await tx.query<{ employee_id: string; status: string }>(
            "SELECT DISTINCT ON (employee_id) employee_id,status FROM payroll_transfers WHERE month=$1 ORDER BY employee_id,batch_id DESC",
            [month]
          )
          const list = []
          for (const r of rows) {
            const actual = await calculate(
              tx,
              month,
              r.employee_id,
              adjustment.parse(r.adjustments)
            )
            const snapshot = r.settled ?? r.draft
            const applied = await tx.query<{ target: string; amount: number }>(
              'SELECT target_month AS target,amount FROM payroll_corrections WHERE source_month=$1 AND employee_id=$2 ORDER BY id',
              [month, r.employee_id]
            )
            const remaining =
              actual.result.net - snapshot.net - applied.reduce((sum, c) => sum + c.amount, 0)
            list.push({
              snapshot: snapshot.sheet || r.settled ? { ...snapshot, team: Object.hasOwn(snapshot,'team') ? snapshot.team : actual.result.team } : actual.result,
              cashPaid: !!r.cash_paid_on,
              hash: r.settled_hash ?? r.fingerprint,
              changed:
                actual.hash !== (r.settled_hash ?? r.fingerprint) &&
                !(r.settled && !r.settled.sheet && actual.legacyHash === r.settled_hash),
              applied,
              remaining,
              currentHash: actual.hash,
              delta: actual.result.net - snapshot.net,
              settled: !!r.settled,
              transferStatus: transfers.find((t) => t.employee_id === r.employee_id)?.status ?? '',
              adjustments: adjustment.parse(r.adjustments)
            })
          }
          return list
        })
      })
      api.post('/run', async (req) => {
        const { month } = z.object({ month: monthSchema }).parse(req.body)
        closed(month)
        await runPayroll(db, month, false, scope(req,'payroll.calculate'))
        return { ok: true }
      })
      api.post('/preview', async (req) => {
        const x = z
          .object({ month: monthSchema, id: z.string(), changes: adjustment })
          .parse(req.body)
        return db.transaction(async (tx) => {
          const r = await lineFor(tx, x.month, x.id)
          requireValue(!r.settled, '此期已確認')
          return (await calculate(tx, x.month, x.id, x.changes)).result
        })
      })
      api.post('/recalculate', async (req) => {
        const x = z
          .object({ month: monthSchema, id: z.string(), hash: z.string(), changes: adjustment })
          .parse(req.body)
        return db.transaction(async (tx) => {
          await lockPeriod(tx, x.month)
          const r = await lineFor(tx, x.month, x.id)
          requireValue(!r.settled && r.fingerprint === x.hash, '已結算或草稿已更新，請重整')
          requireValue(
            !(
              Object.keys(x.changes.fields).length ||
              x.changes.attendanceDeduction !== null ||
              x.changes.addition ||
              x.changes.deduction ||
              x.changes.bonusLoss ||
              x.changes.reviewedAttendance
            ) || x.changes.reason,
            '請填寫本期調整原因'
          )
          await lockSources(tx)
          if (fingerprint(adjustment.parse(r.adjustments)) !== fingerprint(x.changes)) {
            await tx.query(
              'INSERT INTO payroll_revisions(month,employee_id,snapshot,reason,actor) VALUES($1,$2,$3::jsonb,$4,$5)',
              [
                x.month,
                x.id,
                JSON.stringify(r.draft),
                x.changes.reason || '恢復系統試算',
                principal(req).actor
              ]
            )
          }
          await refresh(tx, x.month, x.id, x.changes)
          return { ok: true }
        })
      })
      api.post('/settle', async (req) => {
        const x = z.object({ month: monthSchema, rows: selection }).parse(req.body)
        closed(x.month)
        return db.transaction(async (tx) => {
          await lockPeriod(tx, x.month)
          await lockSources(tx)
          for (const s of x.rows) {
            const r = await lineFor(tx, x.month, s.id),
              a = await calculate(tx, x.month, s.id, adjustment.parse(r.adjustments))
            requireValue(
              !r.settled && s.hash === a.hash && s.hash === r.fingerprint,
              s.id + ' 資料已變動或已結算，請重新試算'
            )
            requireValue(!a.result.issues.length, s.id + '：' + a.result.issues.join('、'))
            await tx.query(
              'UPDATE payroll_lines SET settled=draft,settled_hash=fingerprint,settled_at=now() WHERE month=$1 AND employee_id=$2',
              [x.month, s.id]
            )
          }
          return { ok: true }
        })
      })
      api.post('/reopen', async (req) => {
        const x = z
          .object({ month: monthSchema, id: z.string(), reason: z.string().trim().min(1).max(300) })
          .parse(req.body)
        return db.transaction(async (tx) => {
          await lockPeriod(tx, x.month)
          const r = await lineFor(tx, x.month, x.id)
          const transfers = await tx.query(
            "SELECT status FROM payroll_transfers WHERE month=$1 AND employee_id=$2 AND status<>'returned'",
            [x.month, x.id]
          )
          requireValue(
            r.settled && !r.cash_paid_on && !transfers.length,
            '須先確認銀行退件；已入帳款項須另作差額調整'
          )
          await tx.query(
            'INSERT INTO payroll_revisions(month,employee_id,snapshot,reason,actor) VALUES($1,$2,$3::jsonb,$4,$5)',
            [x.month, x.id, JSON.stringify(r.settled), x.reason, principal(req).actor]
          )
          await tx.query(
            'UPDATE payroll_lines SET settled=NULL,settled_hash=NULL,settled_at=NULL WHERE month=$1 AND employee_id=$2',
            [x.month, x.id]
          )
          await refresh(tx, x.month, x.id, r.adjustments)
          return { ok: true }
        })
      })
      api.post('/corrections', async (req) => {
        const x = z
          .object({
            month: monthSchema,
            target: monthSchema,
            id: z.string(),
            reason: z.string().trim().min(1).max(300),
            hash: z.string()
          })
          .parse(req.body)
        requireValue(x.target > x.month, '差額須列入較晚的薪期')
        return db.transaction(async (tx) => {
          await lockPeriod(tx, x.month)
          await tx.query('INSERT INTO payroll_periods(month) VALUES($1) ON CONFLICT DO NOTHING', [
            x.target
          ])
          await lockPeriod(tx, x.target)
          await lockSources(tx)
          const r = await lineFor(tx, x.month, x.id)
          requireValue(
            r.settled &&
              (!r.settled.cash || r.cash_paid_on) &&
              (!r.settled.transfer || (
                  await tx.query(
                    "SELECT 1 FROM payroll_transfers WHERE month=$1 AND employee_id=$2 AND status='paid'",
                    [x.month, x.id]
                  )
                ).length),
            '僅限已入帳的薪資'
          )
          requireValue(
            !(
              await tx.query(
                'SELECT 1 FROM payroll_lines WHERE month=$1 AND employee_id=$2 AND settled IS NOT NULL',
                [x.target, x.id]
              )
            ).length,
            '目標薪期已結算'
          )
          const actual = await calculate(tx, x.month, x.id, adjustment.parse(r.adjustments))
          requireValue(
            actual.hash === x.hash && !actual.result.issues.length,
            '來源已變更或仍有待處理項目'
          )
          const [prev] = await tx.query<{ snapshot: PayrollResult }>(
            'SELECT snapshot FROM payroll_corrections WHERE source_month=$1 AND employee_id=$2 ORDER BY id DESC LIMIT 1',
            [x.month, x.id]
          )
          const amount = actual.result.net - (prev?.snapshot ?? r.settled).net
          requireValue(amount !== 0, '此差額已處理或無金額差異')
          await tx.query(
            'INSERT INTO payroll_corrections(source_month,target_month,employee_id,source_hash,snapshot,amount,reason,actor) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8)',
            [
              x.month,
              x.target,
              x.id,
              actual.hash,
              JSON.stringify(actual.result),
              amount,
              x.reason,
              principal(req).actor
            ]
          )
          return { ok: true }
        })
      })
      api.get('/revisions', async (req) => {
        const x = z.object({ month: monthSchema, id: z.string() }).parse(req.query)
        return db.query(
          'SELECT snapshot,reason,created_at AS at,actor FROM payroll_revisions WHERE month=$1 AND employee_id=$2 ORDER BY id DESC',
          [x.month, x.id]
        )
      })
      api.post('/export', async (req) => {
        const x = z
          .object({
            month: monthSchema,
            date: z.iso.date(),
            rows: selection,
            confirmMixed: z.boolean().default(false)
          })
          .parse(req.body)
        return db.transaction(async (tx) => {
          await lockPeriod(tx, x.month)
          await lockSources(tx)
          const rows: TransferRow[] = []
          for (const s of x.rows) {
            const r = await lineFor(tx, x.month, s.id)
            const a = await calculate(tx, x.month, s.id, adjustment.parse(r.adjustments))
            requireValue(
              r.settled &&
                (a.hash === r.settled_hash ||
                  (!r.settled.sheet && a.legacyHash === r.settled_hash)) &&
                s.hash === r.settled_hash,
              s.id + ' 尚未結算或結算後資料異動'
            )
            requireValue(r.settled.transfer > 0, s.id + ' 無薪轉金額')
            requireValue(!r.settled.cash || x.confirmMixed, '請確認現金另付的薪轉拆分')
            requireValue(
              !(
                await tx.query(
                  "SELECT 1 FROM payroll_transfers WHERE month=$1 AND employee_id=$2 AND status<>'returned'",
                  [x.month, s.id]
                )
              ).length,
              s.id + ' 已在其他薪轉批次'
            )
            const p = await bankDetails(
              tx,
              s.id,
              x.date,
              adjustment.parse(r.adjustments).fields.G as string | undefined
            )
            requireValue(r.settled.title && r.settled.department, s.id + ' 缺少職稱或單位')
            rows.push({ line: r.settled, account: p.account, nationalId: p.nationalId })
          }
          const file = await yuantaFile(rows, x.date),
            total = rows.reduce((sum, r) => sum + r.line.transfer, 0)
          const [batch] = await tx.query<{ id: number }>(
            'INSERT INTO payroll_batches(month,pay_date,actor,total,file) VALUES($1,$2,$3,$4,$5) RETURNING id',
            [x.month, x.date, principal(req).actor, total, file]
          )
          for (const r of rows)
            await tx.query(
              'INSERT INTO payroll_transfers(month,employee_id,batch_id,amount,bank_hash) VALUES($1,$2,$3,$4,$5)',
              [
                x.month,
                r.line.id,
                batch!.id,
                r.line.transfer,
                fingerprint([r.nationalId, r.account])
              ]
            )
          return { id: batch!.id, content: file.toString('base64') }
        })
      })
      api.get('/batches', async (req) => {
        const { month } = z.object({ month: monthSchema }).parse(req.query)
        return db.query(
          `SELECT b.id,b.pay_date::text AS date,b.total::float8 AS total,b.actor,b.created_at AS at,
        jsonb_agg(jsonb_build_object('id',t.employee_id,'amount',t.amount,'status',t.status) ORDER BY t.employee_id) AS transfers
        FROM payroll_batches b JOIN payroll_transfers t ON t.batch_id=b.id WHERE b.month=$1 GROUP BY b.id HAVING ($2::text[] IS NULL OR bool_and(t.employee_id=ANY($2))) ORDER BY b.id DESC`,
          [month,scope(req,'payroll.view')]
        )
      })
      api.post('/receipt', async (req) => {
        const x = z
          .object({ batch: z.number().int(), id: z.string(), status: z.enum(['paid', 'returned']) })
          .parse(req.body)
        const updated = await db.transaction(async (tx) => {
          const [batch] = await tx.query<{ month: string }>(
            'SELECT month FROM payroll_batches WHERE id=$1',
            [x.batch]
          )
          requireValue(batch, '批次不存在')
          await lockPeriod(tx, batch.month)
          return tx.query(
            "UPDATE payroll_transfers SET status=$3 WHERE batch_id=$1 AND employee_id=$2 AND status='exported' RETURNING status",
            [x.batch, x.id, x.status]
          )
        })
        requireValue(updated.length, '交易狀態已變更')
        return { ok: true }
      })
      api.get('/file/:id', async (req) => {
        const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params)
        return db.transaction(async (tx) => {
          const [b] = await tx.query<{ month: string; date: string; content: string }>(
            "SELECT month,pay_date::text AS date,encode(file,'base64') AS content FROM payroll_batches WHERE id=$1",
            [id]
          )
          requireValue(b, '批次不存在')
          await lockPeriod(tx, b.month)
          await lockSources(tx)
          const members = await tx.query<{
            employee_id: string
            status: string
            bank_hash: string
          }>(
            'SELECT employee_id,status,bank_hash FROM payroll_transfers WHERE batch_id=$1 ORDER BY employee_id FOR UPDATE',
            [id]
          )
          for (const m of members) {
            requireValue(m.status === 'exported', '本批次已收到銀行回覆')
            const r = await lineFor(tx, b.month, m.employee_id)
            const a = await calculate(tx, b.month, m.employee_id, adjustment.parse(r.adjustments))
            const p = await bankDetails(
              tx,
              m.employee_id,
              b.date,
              adjustment.parse(r.adjustments).fields.G as string | undefined
            )
            requireValue(
              (a.hash === r.settled_hash ||
                (!r.settled?.sheet && a.legacyHash === r.settled_hash)) &&
                fingerprint([p.nationalId, p.account]) === m.bank_hash,
              '薪資或帳戶已變更，請先核對原批次'
            )
          }
          return { id, content: b.content }
        })
      })
    },
    { prefix: adminId?'/payroll':'/api/v1/payroll' }
  )
}
