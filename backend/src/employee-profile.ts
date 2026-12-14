import { adminWrite } from './admin-contract.js'
import { publishedSlips } from './payslips.js'
import { adjacentMonth } from './payroll-calc.js'
import { adminIdentity, lockGrantChanges, type AdminIdentity } from './admin-scope.js'
import { may } from './admin-hr.js'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { estimateInsurance, insuranceInputs } from './insurance-estimate.js'
import { legacyEmployeeAmounts } from './employee-insurance.js'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import { principal } from './security.js'
import { ApiError, sendError } from './errors.js'
import { taipeiDate } from './probation.js'
import { audit } from './audit.js'

const amount = z.number().nonnegative().finite().nullable().optional()
const text = z.string().trim().max(120).optional()
const compensation = z
  .strictObject({
    payment: z.enum(['', '現金', '薪轉', '現金+薪轉']).optional(),
    insuranceStarts: z.iso.date().nullable().optional(),
    insuranceEnds: z.iso.date().nullable().optional(),
    bank: text,
    account: text,
    transferAmount: amount,
    insuranceGroup: text,
    dependents: z.number().int().min(0).max(20).nullable().optional(),
    pensionRate: z.number().min(0).max(6).nullable().optional(),
    probationSalary: amount,
    regularSalary: amount,
    latePolicy: z.enum(['standard', 'marketingOffice']).optional(),
    insuranceAllowance: amount,
    meal: amount,
    travel: amount,
    attendanceBonus: amount,
    insuranceMode: z.literal('employee').optional(),
    premiumModel: z.enum(['rates', 'amounts']).optional(),
    accidentBase: amount,
    accidentRate: amount,
    laborShare: amount,
    healthShare: amount,
    laborBase: amount,
    healthBase: amount,
    pensionBase: amount,
    employerLabor: amount,
    employerHealth: amount,
    employerPension: amount,
    advanceRate: z.number().min(0).max(100).nullable().optional(),
    insurer: text,
    bracket: text,
    laborInsurance: amount,
    healthInsurance: amount,
    pension: amount,
  })
  .refine((v) => !v.insuranceStarts || !v.insuranceEnds || v.insuranceEnds >= v.insuranceStarts, {
    message: '投保迄日不可早於起日',
    path: ['insuranceEnds'],
  })
  .refine(
    (v) =>
      v.payment !== '現金+薪轉' ||
      (typeof v.transferAmount === 'number' &&
        Number.isSafeInteger(v.transferAmount) &&
        v.transferAmount > 0),
    { message: '混合發放須設定固定薪轉金額', path: ['transferAmount'] }
  )
const upload = z.strictObject({
  purpose: z.enum(['員工資料表', '加保', '退保', '其他']).default('其他'),
  filename: z.string().trim().min(1).max(250),
  content: z.base64().min(4).max(6990508),
})
type Params = { Params: { id: string; fileId: string } }

async function salaryVersion(tx: SqlExecutor, employee: string, date: string) {
  const [row] = await tx.query<{
    starts: string
    details: Record<string, unknown>
    revision: number
  }>(
    `SELECT v.starts::text,v.details,coalesce((SELECT max(h.id) FROM salary_version_history h
      WHERE h.employee_id=v.employee_id AND h.starts=v.starts),0) AS revision
      FROM salary_versions v WHERE v.employee_id=$1 AND v.starts<=$2 ORDER BY v.starts DESC LIMIT 1`,
    [employee, date]
  )
  return row ?? { starts: null, details: {}, revision: 0 }
}

async function amountsOnDate(tx: SqlExecutor, details: Record<string, unknown>, date: string) {
  if (details.premiumModel !== 'rates') return legacyEmployeeAmounts(tx, details, date)
  try {
    return estimateInsurance(details, date)
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    return {
      laborInsurance: null,
      healthInsurance: null,
      employerLabor: null,
      employerHealth: null,
      employerPension: null,
    }
  }
}

export function registerEmployeeProfile(
  app: FastifyInstance,
  db: Database,
  who?: (req: FastifyRequest) => AdminIdentity,
  v2 = false
) {
  function profileError(reply: FastifyReply, error: unknown) {
    if (who) throw error
    return sendError(reply, error)
  }
  const base = who ? '/hr/employees/:id' : '/api/v1/employees/:id'
  async function authorize(
    req: FastifyRequest<Params>,
    area: 'attachments' | 'compensation',
    tx?: SqlExecutor
  ) {
    const id = req.params.id
    if (!who) {
      const actor = principal(req)
      const rows = await (tx ?? db).query('SELECT 1 FROM employees WHERE id=$1', [id])
      if (!rows.length) throw new ApiError(404, '員工不存在')
      return actor
    }
    if (tx) await lockGrantChanges(tx)
    const user = tx ? await adminIdentity(tx, who(req)) : who(req)
    const [person] = await (tx ?? db).query<{ company_id: number; department_id: number }>(
      'SELECT company_id,department_id FROM employees WHERE id=$1' + (tx ? ' FOR UPDATE' : ''),
      [id]
    )
    const allowed = (permission: string) =>
      person && may(user, permission, person.company_id, person.department_id)
    const salary = area === 'compensation'
    if (!allowed('people.view') || !allowed(salary ? 'compensation.view' : 'attachments.read'))
      throw new ApiError(403, '此員工資料不在授權範圍內')
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      !allowed(salary ? 'compensation.edit' : 'attachments.upload')
    )
      throw new ApiError(403, '沒有此員工的編輯權限')
    return { actor: 'admin:' + user.id }
  }
  function write<T>(req: FastifyRequest, fn: (tx: SqlExecutor) => Promise<T>) {
    return v2 ? adminWrite(db, req, fn) : db.transaction(fn)
  }
  if (v2)
    app.get<Params>(base + '/slips', async (req) => {
      const u = who!(req)
      const [person] = await db.query<{ company_id: number; department_id: number }>(
        'SELECT company_id,department_id FROM employees WHERE id=$1',
        [req.params.id]
      )
      if (
        !person ||
        !may(u, 'people.view', person.company_id, person.department_id) ||
        !may(u, 'payroll.view', person.company_id, person.department_id)
      )
        throw new ApiError(403, '缺少薪資單查看權')
      const { view, month } = z
        .object({
          view: z.enum(['current', 'history']).optional(),
          month: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .optional(),
        })
        .parse(req.query)
      const currentMonth = adjacentMonth(taipeiDate().slice(0, 7), -1)
      const slips = (await publishedSlips(db, req.params.id, taipeiDate(), u.id)).filter(
        (x) =>
          (!month || month === x.month) &&
          (!view || (view === 'current') === (x.month === currentMonth))
      )
      return { currentMonth, slips }
    })
  app.get<Params>(base + '/compensation', async (req, reply) => {
    try {
      await authorize(req, 'compensation')
      const date = z.iso
        .date()
        .default(taipeiDate())
        .parse(
          (req.query as { asOf?: string; date?: string }).asOf ??
            (req.query as { date?: string }).date
        )
      const [row] = await db.query(
        'SELECT details FROM salary_versions WHERE employee_id=$1 AND starts<=$2 ORDER BY starts DESC LIMIT 1',
        [req.params.id, date]
      )
      const details = row?.details as Record<string, unknown> | undefined
      return details ? { ...details, ...(await amountsOnDate(db, details, date)) } : {}
    } catch (e) {
      return profileError(reply, e)
    }
  })
  app.get<Params>(base + '/compensation/version', async (req, reply) => {
    try {
      await authorize(req, 'compensation')
      const { date } = z.object({ date: z.iso.date() }).parse(req.query)
      const version = await salaryVersion(db, req.params.id, date)
      return { ...version, insuranceDefaults: await amountsOnDate(db, version.details, date) }
    } catch (e) {
      return profileError(reply, e)
    }
  })
  app.get<Params>(base + '/compensation/history', async (req, reply) => {
    try {
      await authorize(req, 'compensation')
      return await db.query(
        `SELECT id,starts::text,details,actor,changed_at AS at
        FROM salary_version_history WHERE employee_id=$1 ORDER BY starts DESC,id DESC`,
        [req.params.id]
      )
    } catch (e) {
      return profileError(reply, e)
    }
  })
  app.post<Params>(base + '/compensation/estimate', async (req, reply) => {
    try {
      await authorize(req, 'compensation')
      const { date } = z.object({ date: z.iso.date() }).parse(req.query)
      return estimateInsurance(insuranceInputs.parse(req.body), date)
    } catch (e) {
      return profileError(reply, e instanceof RangeError ? new ApiError(422, e.message) : e)
    }
  })
  app.route<Params>({
    method: v2 ? 'POST' : 'PUT',
    url: base + (v2 ? '/compensation/versions' : '/compensation'),
    handler: async (req, reply) => {
      try {
        await authorize(req, 'compensation')
        const cmd = v2
          ? z
              .strictObject({
                details: compensation,
                effectiveFrom: z.iso.date(),
                version: z.number().int().nonnegative(),
                reason: z.string().trim().min(1).max(500),
              })
              .parse(req.body)
          : null
        const input = cmd?.details ?? compensation.parse(req.body)
        const { starts, revision } = z
          .object({
            starts: z.iso.date().default(taipeiDate()),
            revision: z.coerce.number().int().nonnegative().optional(),
          })
          .parse(cmd ? { starts: cmd.effectiveFrom, revision: cmd.version } : req.query)
        let details = input
        if (input.premiumModel === 'rates') {
          try {
            details = {
              ...input,
              ...insuranceInputs.parse(input),
              ...estimateInsurance(input, starts),
              insuranceMode: 'employee',
            }
          } catch (e) {
            if (e instanceof RangeError) throw new ApiError(422, e.message)
            throw e
          }
        }
        await write(req, async (tx) => {
          const actor = await authorize(req, 'compensation', tx)
          if (!who)
            await tx.query('SELECT id FROM employees WHERE id=$1 FOR UPDATE', [req.params.id])
          const previous = await salaryVersion(tx, req.params.id, starts)
          if (revision !== undefined && previous.revision !== revision)
            throw new ApiError(409, '薪資投保版本已更新，請重新載入')
          await tx.query(
            `INSERT INTO salary_versions(employee_id,starts,details) VALUES($1,$2,$3::jsonb)
          ON CONFLICT(employee_id,starts) DO UPDATE SET details=excluded.details`,
            [req.params.id, starts, JSON.stringify(details)]
          )
          const [current] = await tx.query(
            'SELECT details FROM salary_versions WHERE employee_id=$1 AND starts<=$2 ORDER BY starts DESC LIMIT 1',
            [req.params.id, taipeiDate()]
          )
          if (current)
            await tx.query(
              `INSERT INTO employee_compensation(employee_id,details) VALUES ($1,$2::jsonb)
          ON CONFLICT(employee_id) DO UPDATE SET details=excluded.details`,
              [req.params.id, JSON.stringify(current.details)]
            )
          const [version] = await tx.query(
            `INSERT INTO salary_version_history(employee_id,starts,details,actor,changed_at)
          VALUES($1,$2,$3::jsonb,$4,now()) RETURNING id`,
            [req.params.id, starts, JSON.stringify(details), actor.actor]
          )
          await audit(
            tx,
            actor,
            'update',
            'employee_compensation',
            req.params.id,
            { version: previous.revision },
            { version: version!.id },
            cmd?.reason ?? '更新薪資投保',
            starts
          )
          return { version: version!.id }
        })
        return details
      } catch (e) {
        return profileError(reply, e)
      }
    },
  })
  app.get<Params>(base + '/attachments', async (req, reply) => {
    try {
      await authorize(req, 'attachments')
      return await db.query(
        'SELECT id,filename,purpose,octet_length(content) AS size,uploaded_at AS "uploadedAt",uploaded_by AS "uploadedBy" FROM employee_attachments WHERE employee_id=$1 ORDER BY id',
        [req.params.id]
      )
    } catch (e) {
      return profileError(reply, e)
    }
  })
  app.post<Params>(base + '/attachments', { bodyLimit: 7_100_000 }, async (req, reply) => {
    try {
      await authorize(req, 'attachments')
      if(v2){
        const {fileId,purpose}=z.strictObject({fileId:z.coerce.number().int().positive(),purpose:upload.shape.purpose}).parse(req.body)
        const result=await write(req,async tx=>{
          const actor=await authorize(req,'attachments',tx)
          const [row]=await tx.query(`UPDATE employee_attachments SET purpose=$4 WHERE employee_id=$1 AND id=$2 AND uploaded_by=$3 AND purpose='其他'
          RETURNING id,filename,purpose,uploaded_at AS "uploadedAt",uploaded_by AS "uploadedBy",octet_length(content) AS size`,[req.params.id,fileId,actor.actor,purpose])
          if(!row)throw new ApiError(404,'找不到可歸檔的附件')
          await audit(tx,actor,'classify','employee_attachment',req.params.id,{},{fileId,purpose})
          return row
        })
        return reply.code(201).send(result)
      }
      if(who)throw new ApiError(403,'請使用共用檔案上傳')
      const { filename, content, purpose } = upload.parse(req.body)
      if (Buffer.from(content, 'base64').length > 5 * 1024 * 1024)
        throw new ApiError(413, '附件上限為 5 MiB')
      const file = await write(req, async (tx) => {
        const actor = await authorize(req, 'attachments', tx)
        const [row] = await tx.query(
          'INSERT INTO employee_attachments(employee_id,filename,content,uploaded_by,purpose) VALUES ($1,$2,decode($3,\'base64\'),$4,$5) RETURNING id, filename,purpose,uploaded_at AS "uploadedAt",uploaded_by AS "uploadedBy", octet_length(content) AS size',
          [req.params.id, filename, content, actor.actor, purpose]
        )
        await audit(
          tx,
          actor,
          'create',
          'employee_attachment',
          req.params.id,
          {},
          { fileId: row!.id }
        )
        return row
      })
      return reply.code(201).send(file)
    } catch (e) {
      return profileError(reply, e)
    }
  })
  app.get<Params>(base + '/attachments/:fileId', async (req, reply) => {
    try {
      await authorize(req, 'attachments')
      const fileId = z.coerce.number().int().positive().parse(req.params.fileId)
      const [file] = await db.query(
        "SELECT filename,encode(content,'base64') AS content FROM employee_attachments WHERE employee_id=$1 AND id=$2",
        [req.params.id, fileId]
      )
      if (!file) throw new ApiError(404, '找不到附件')
      return file
    } catch (e) {
      return profileError(reply, e)
    }
  })
}
