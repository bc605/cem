import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from './db.js'
import type { AdminIdentity } from './admin-scope.js'
import { adminWrite } from './admin-contract.js'
import { ApiError } from './errors.js'
import { idSchema } from './finance-scope.js'
import { may } from './admin-hr.js'

const formats = [
  ['application/pdf', 'pdf', '255044462d'],
  ['image/png', 'png', '89504e470d0a1a0a'],
  ['image/jpeg', 'jpe?g', 'ffd8ff']
] as const
const limit = 5 * 1024 * 1024

export function registerResources(
  api: FastifyInstance,
  db: Database,
  identity: (req: FastifyRequest) => AdminIdentity
) {
  api.get('/jobs/:id', async (req) => {
    const id = z.object({ id: z.string().regex(/^[1-9]\d{0,18}$/) }).parse(req.params).id
    const [row] = await db.query(
      `SELECT j.id::text,j.state,j.progress,j.failure_code AS "failureCode",j.result_ref AS "resultRef"
   FROM job_runs j WHERE j.id::text=$1 AND j.requested_by=$2 AND EXISTS(
    SELECT 1 FROM admin_effective_grants g WHERE g.account_id=j.requested_by AND g.company_id=j.company_id
    AND g.permission=j.required_permission AND (g.department_id IS NULL OR g.department_id=j.department_id))`,
      [id, identity(req).id]
    )
    if (!row) throw new ApiError(404, '查無任務')
    return row
  })
  api.get('/options/:kind', async (req) => {
    const { kind } = z
      .object({ kind: z.enum(['companies', 'departments', 'groups']) })
      .parse(req.params)
    const { companyId, purpose, keyword } = z
      .object({
        companyId: idSchema.optional(),
        purpose: z.enum(['assign', 'users', 'groups']).default('assign'),
        keyword: z.string().trim().max(100).default('')
      })
      .parse(req.query)
    const u = identity(req)
    const scopes = u.grants.filter(
      (g) =>
        g.permission === (purpose === 'groups' ? 'system.groups.view' : 'system.users.view') &&
        (!companyId || companyId === g.companyId)
    )
    if (kind === 'companies')
      return scopes
        .filter((g) => g.company.includes(keyword))
        .map((g) => ({ id: g.companyId, label: g.company }))
    if (
      !companyId ||
      purpose !== 'assign' ||
      !scopes.length ||
      !u.grants.some((g) => g.companyId === companyId && g.permission === 'system.users.assign')
    )
      throw new ApiError(403, '需要公司指派權限')
    return db.query(
      kind === 'departments'
        ? `SELECT id,name AS label FROM departments WHERE company_id=$1 AND status='active' AND name ILIKE '%'||$2||'%' ORDER BY name,id`
        : `SELECT id,name AS label FROM permission_groups p WHERE enabled AND created_for_company_id=$1 AND name ILIKE '%'||$2||'%'
     AND NOT EXISTS (SELECT 1 FROM group_permissions k WHERE k.group_id=p.id AND NOT EXISTS (
       SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$3 AND g.department_id IS NULL AND g.company_id=$1 AND g.permission=k.permission))
     ORDER BY name,id`,
      kind === 'departments' ? [companyId, keyword] : [companyId, keyword, u.id]
    )
  })
  // Only registered parent types can be used. No free-standing blobs or bank files.
  api.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, (_req, body, done) =>
    done(null, body)
  )
  api.post('/files', { bodyLimit: limit + 16384 }, async (req, reply) => {
    if (!Buffer.isBuffer(req.body)) throw new ApiError(422, '請提供 multipart 附件')
    const form = await new Response(new Uint8Array(req.body), {
      headers: { 'Content-Type': req.headers['content-type']! }
    })
      .formData()
      .catch(() => null)
    if (!form || Array.from(form.keys()).length !== 3 || form.get('purpose') !== 'employee')
      throw new ApiError(422, '附件用途或欄位錯誤')
    const parent = z.string().trim().min(1).max(32).parse(form.get('parentId'))
    const file = form.get('file')
    if (
      !file ||
      typeof file === 'string' ||
      file.size > limit ||
      file.name.length > 250 ||
      /[\x00-\x1f/\\]/.test(file.name)
    )
      throw new ApiError(422, '檔名或檔案大小錯誤')
    const bytes = Buffer.from(await file.arrayBuffer())
    if (
      !formats.some(
        ([mime, ext, magic]) =>
          file.type === mime &&
          new RegExp('\\.(' + ext + ')$', 'i').test(file.name) &&
          bytes.subarray(0, 8).toString('hex').startsWith(magic)
      )
    )
      throw new ApiError(422, '限 PDF、PNG、JPEG')
    const result = await adminWrite(db, req, async (tx, u) => {
      const [e] = await tx.query<{ company_id: number; department_id: number }>(
        'SELECT company_id,department_id FROM employees WHERE id=$1 FOR SHARE',
        [parent]
      )
      if (
        !e ||
        !['people.view', 'attachments.upload'].every((k) =>
          may(u, k, e.company_id, e.department_id)
        )
      )
        throw new ApiError(404, '找不到可用的員工')
      const [row] = await tx.query(
        'INSERT INTO employee_attachments(employee_id,filename,content,uploaded_by) VALUES($1,$2,$3,$4) RETURNING id',
        [parent, file.name, bytes,'admin:'+u.id]
      )
      await tx.query(
        "INSERT INTO audit_events(actor,action,entity_type,entity_id,after_summary) VALUES($1,'create','employee_attachment',$2,$3)",
        ['admin:' + u.id, parent, JSON.stringify({ fileId: row!.id })]
      )
      return { fileId: String(row!.id) }
    })
    return reply.code(201).send(result)
  })
  api.get('/files/:id', async (req, reply) => {
    const { id } = z.object({ id: idSchema }).parse(req.params)
    const [file] = await db.query<{ filename: string; content: Uint8Array }>(
      `SELECT f.filename,f.content FROM employee_attachments f
     JOIN employees e ON e.id=f.employee_id WHERE f.id=$1 AND NOT EXISTS(
       SELECT 1 FROM unnest(ARRAY['people.view','attachments.read']) k(permission) WHERE NOT EXISTS(
         SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$2 AND g.permission=k.permission AND g.company_id=e.company_id
         AND (g.department_id IS NULL OR g.department_id=e.department_id)))`,
      [id, identity(req).id]
    )
    if (!file) throw new ApiError(404, '查無附件')
    return reply
      .type('application/octet-stream')
      .header('X-Content-Type-Options', 'nosniff')
      .header(
        'Content-Disposition',
        "attachment; filename*=UTF-8''" + encodeURIComponent(file.filename)
      )
      .send(Buffer.from(file.content))
  })
}
