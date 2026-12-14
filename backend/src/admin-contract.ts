import { createHash, createHmac } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ApiError } from './errors.js'
import { lockGrantChanges, adminIdentity, type AdminIdentity } from './admin-scope.js'
import type { Database, SqlExecutor } from './db.js'

const authenticated = new WeakMap<FastifyRequest, { hash: string; actor: AdminIdentity }>()
export function rememberSession(req: FastifyRequest, hash: string, actor: AdminIdentity) {
  authenticated.set(req, { hash, actor })
}
export function isV2(req: FastifyRequest) {
  return req.routeOptions.url?.startsWith('/api/v2/admin/')
}
export function authorizationVersion(u: AdminIdentity) {
  return createHash('sha256')
    .update(
      JSON.stringify([...u.grants, ...u.departmentGrants].map((x) => JSON.stringify(x)).sort())
    )
    .digest('hex')
}
function external(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => external(item))
  if (value instanceof Date) return value.toISOString()
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, external(v, k)]))
  return typeof value === 'number' && /^(id|.*Id)$/.test(key) ? String(value) : value
}
class CommandConflict extends ApiError {}
export function installContract(api: FastifyInstance) {
  api.addHook('preSerialization', async (req, reply, payload) => {
    if (reply.statusCode >= 400) return payload
    return { data: external(payload), requestId: req.id }
  })
  api.setErrorHandler((err, req, reply) => {
    const invalid = err instanceof z.ZodError
    const dbConflict = ['23505', '23514', '23503'].includes(String((err as { code?: string }).code))
    const status =
      err instanceof ApiError
        ? err.statusCode
        : invalid
          ? 422
          : dbConflict
            ? 409
            : (err as { statusCode?: number }).statusCode === 413
              ? 413
              : (err as { statusCode?: number }).statusCode === 400
                ? 400
                : 500
    const codes: Record<number, string> = {
      413: 'FILE_TOO_LARGE',
      400: 'INVALID_INPUT',
      401: 'SESSION_EXPIRED',
      403: 'ACTION_DENIED',
      404: 'NOT_FOUND',
      409: 'STATE_CONFLICT',
      422: 'INVALID_INPUT',
      429: 'TOO_MANY_REQUESTS'
    }
    const message =
      err instanceof ApiError
        ? err.message
        : dbConflict
          ? '資料重複或仍被引用'
          : status === 500
            ? '伺服器處理失敗'
            : '請檢查輸入欄位'
    const code =
      err instanceof CommandConflict
        ? 'IDEMPOTENCY_CONFLICT'
        : status === 409 && /重新/.test(message)
          ? 'VERSION_CONFLICT'
          : (codes[status] ?? 'INTERNAL_ERROR')
    const fields = invalid ? err.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) : []
    return reply.code(status).send({ code, message, fields, requestId: req.id })
  })
  api.addHook('preValidation', async (req) => {
    if (
      Buffer.isBuffer(req.body) ||
      !req.body ||
      typeof req.body !== 'object' ||
      Array.isArray(req.body)
    )
      return
    const b = req.body as Record<string, unknown>
    for (const [key, internal] of [
      ['expectedVersion', 'version'],
      ['actionCodes', 'permissions'],
      ['initialPassword', 'password']
    ] as const) {
      if (key in b) {
        if (internal in b) throw new ApiError(422, '重複指定欄位')
        b[internal] = b[key]
        delete b[key]
      }
    }
    if ('scopeType' in b) {
      if ('companyWide' in b) throw new ApiError(422, '重複指定範圍')
      b.companyWide = z.enum(['company', 'departments']).parse(b.scopeType) === 'company'
      delete b.scopeType
      b.departments = z
        .array(
          z.strictObject({
            departmentId: z.union([z.number(), z.string()]),
            includeDescendants: z.boolean().default(false)
          })
        )
        .parse(b.departments ?? (b.companyWide ? [] : undefined))
        .map((d) => ({ id: d.departmentId, includeDescendants: d.includeDescendants }))
    }
  })
}

const coreActions = [
  'system.users.view',
  'system.users.assign',
  'system.groups.view',
  'system.groups.edit'
]
async function protectStanding(tx: SqlExecutor) {
  const broken = await tx.query(
    `SELECT a.id FROM admin_accounts a WHERE a.standing AND
 EXISTS(SELECT 1 FROM unnest($1::text[]) AS k(permission) WHERE NOT EXISTS(
 SELECT 1 FROM admin_effective_grants g WHERE g.account_id=a.id AND g.company_id=a.company_id
 AND g.department_id IS NULL AND g.permission=k.permission)) LIMIT 1`,
    [coreActions]
  )
  if (broken.length) throw new ApiError(409, '此異動會中斷常備帳號的管理權，請先交接')
}
export async function adminWrite<T>(
  db: Database,
  req: FastifyRequest,
  run: (tx: SqlExecutor, user: AdminIdentity) => Promise<T>
): Promise<T> {
  const session = authenticated.get(req)
  if (!session) throw new ApiError(401, '請重新登入')
  const key = isV2(req) && !req.routeOptions.url?.endsWith('/preview')
    ? z.string().trim().min(1).max(128).parse(req.headers['idempotency-key'])
    : null
  return db.transaction(async (tx) => {
    await lockGrantChanges(tx)
    const [valid] = await tx.query(
      'SELECT 1 FROM admin_sessions s JOIN admin_accounts a ON a.id=s.account_id WHERE s.account_id=$1 AND s.token_hash=$2 AND s.expires_at>now() AND a.enabled FOR SHARE',
      [session.actor.id, session.hash]
    )
    if (!valid) throw new ApiError(401, '登入已失效')
    const user = await adminIdentity(tx, session.actor)
    const op = req.method + ' ' + req.url.split('?')[0]
    const args = [user.id, op, key]
    // No login secrets or input payloads are persisted. Replays are bound to this session and its grants.
    const fingerprint = createHmac('sha256', session.hash)
      .update(authorizationVersion(user))
      .update(Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body ?? {}))
      .digest('hex')
    if (key) {
      const [old] = await tx.query<{ fingerprint: string; result: T }>(
        'SELECT fingerprint,result FROM command_receipts WHERE actor_id=$1 AND operation=$2 AND request_key=$3',
        args
      )
      if (old) {
        if (old.fingerprint !== fingerprint)
          throw new CommandConflict(409, '重送內容或授權已改變，請重新查詢')
        return old.result
      }
    }
    const result = await run(tx, user)
    await protectStanding(tx)
    if (key)
      await tx.query(
        'INSERT INTO command_receipts(actor_id,operation,request_key,fingerprint,result) VALUES($1,$2,$3,$4,$5::jsonb)',
        [...args, fingerprint, JSON.stringify(result)]
      )
    return result
  })
}
