import { registerEmployment } from './admin-employment.js'
import { registerResources } from './admin-resources.js'
import {
  adminWrite,
  installContract,
  rememberSession,
  authorizationVersion
} from './admin-contract.js'
import { registerAdminExtras } from './admin-extras.js'
import { idSchema } from './finance-scope.js'
import { registerEmployeeProfile } from './employee-profile.js'
import { registerDashboard } from './dashboard.js'
import { registerPayroll } from './payroll.js'
import { registerFinance } from './finance.js'
import { registerCashbook } from './admin-cashbook.js'
import { createHash, randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { matchesPassword, passwordHash } from './employee-session.js'
import { ApiError, sendError } from './errors.js'
import { paging } from './finance-scope.js'
import type { Database } from './db.js'
import { registerPeopleRecords } from './admin-people-records.js'
import { registerAdminAttendance } from './admin-attendance.js'
import { registerAdminHr } from './admin-hr.js'
import { registerAdminGroups } from './admin-groups.js'
import { adminIdentity, type AdminIdentity } from './admin-scope.js'
import { registerAdminAssignments } from './admin-assignments.js'

const cookie = '__Host-crm_admin'
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const dummy = '0'.repeat(32) + ':' + '0'.repeat(128)
const cookieAttrs = '; Path=/; HttpOnly; Secure; SameSite=Strict'
const loginInput = z.string().trim().min(1).max(120)
const owner = (req: FastifyRequest) =>
  req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(cookie + '='))
    ?.slice(cookie.length + 1) ?? ''

export function registerAdminWorkspace(app: FastifyInstance, db: Database) {
  const attempts = new Map<string, { count: number; until: number }>()
  for (const prefix of ['/api/v1/admin', '/api/v2/admin'])
    app.register(
      async (api) => {
        const identities = new WeakMap<FastifyRequest, AdminIdentity>()
        const v2 = prefix.includes('/v2/')
        if (!v2)
          api.setErrorHandler((err, req, reply) => {
            if (err instanceof ApiError || err instanceof z.ZodError) {
              const status = err instanceof ApiError ? err.statusCode : 422
              const message = err instanceof ApiError ? err.message : '請檢查輸入欄位'
              return reply
                .code(status)
                .send({ code: 'ADMIN_' + status, message, error: message, requestId: req.id })
            }
            return sendError(reply, err)
          })
        if (v2) installContract(api)
        api.addHook('preHandler', async (req, reply) => {
          reply.header('Cache-Control', 'private, no-store')
          if (
            req.method !== 'GET' &&
            req.method !== 'HEAD' &&
            (req.headers['x-hr-request'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site')
          )
            throw new ApiError(403, '請從後台送出操作')
          if (req.routeOptions.url === prefix + '/session/login') return
          const [user] = await db.query<{ id: number; login: string }>(
            `
        SELECT a.id,a.login FROM admin_sessions s JOIN admin_accounts a ON a.id=s.account_id
        WHERE s.token_hash=$1 AND s.expires_at>now() AND a.enabled`,
            [digest(owner(req))]
          )
          if (!user) throw new ApiError(401, '請先登入總後台')
          if(!v2 && process.env.APP_ENV==='production' && !['GET','HEAD'].includes(req.method)
            && /^\/api\/v1\/admin\/(users|permission-groups)(\/|$)/.test(req.routeOptions.url??'')) {
            throw new ApiError(403,'帳號及角色寫入已移至 v2')
          }
          const actor = await adminIdentity(db, user)
          identities.set(req, actor)
          rememberSession(req, digest(owner(req)), actor)
        })
        api.post('/session/login', async (req, reply) => {
          const input = z
            .strictObject({ login: loginInput, password: z.string().min(1).max(128) })
            .parse(req.body)
          const now = Date.now()
          for (const [ip, a] of attempts) if (a.until <= now) attempts.delete(ip)
          const attempt = attempts.get(req.ip) ?? { count: 0, until: now + 600_000 }
          attempts.set(req.ip, attempt)
          if (++attempt.count > 60) throw new ApiError(429, '嘗試過於頻繁，請稍後再試')
          const raw = randomBytes(32).toString('hex')
          const valid = await db.transaction(async (tx) => {
            const [user] = await tx.query<{ id: number; hash: string; locked: boolean }>(
              `
          SELECT id,password_hash AS hash,coalesce(locked_until>now(),false) AS locked
          FROM admin_accounts WHERE lower(trim(login))=lower($1) AND enabled FOR UPDATE`,
              [input.login]
            )
            const match = await matchesPassword(input.password, user?.hash ?? dummy)
            if (!user) return false
            if (!match || user.locked)
              await tx.query(
                "INSERT INTO audit_events(actor,action,entity_type,entity_id,reason) VALUES('anonymous','login_failed','admin_session',$1,'登入失敗')",
                [String(user.id)]
              )
            if (user.locked) return false
            if (!match) {
              await tx.query(
                `UPDATE admin_accounts SET failures=(failures+1)%5,
            locked_until=CASE WHEN failures>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$1`,
                [user.id]
              )
              return false
            }
            await tx.query('UPDATE admin_accounts SET failures=0,locked_until=NULL WHERE id=$1', [
              user.id
            ])
            await tx.query('DELETE FROM admin_sessions WHERE token_hash=$1 OR expires_at<=now()', [
              digest(owner(req))
            ])
            await tx.query("INSERT INTO admin_sessions VALUES($1,$2,now()+interval '8 hours')", [
              digest(raw),
              user.id
            ])
            return true
          })
          if (!valid) throw new ApiError(401, '後台帳號或密碼無效')
          reply.header('Set-Cookie', cookie + '=' + raw + cookieAttrs + '; Max-Age=28800')
          return { ok: true }
        })
        api.get('/session', async (req) => {
          const user = identities.get(req)!
          if (!v2) return user
          const company = new Set(user.grants.map((g) => g.permission))
          const has = (key: string) =>
            company.has(key) ||
            (!key.startsWith('system.') &&
              !['books.view', 'subjects.view'].includes(key) &&
              user.departmentGrants.some((g) => g.permission === key))
          const pages = ['D01']
          const pagesByAction: Record<string, string[]> = {
            'people.view': ['H01', 'H07', 'H11'],
            'organization.view': ['H02', 'H03', 'H04', 'H05', 'H06'],
            'attendance.view': [
              'H01',
              'H08',
              'H09',
              'H10',
              'H12',
              'H13',
              'H14',
              'H15',
              'H16',
              'H17'
            ],
            'payroll.view': ['H01', 'H18', 'H19'],
            'bank.view': ['F01', 'F02'],
            'expense.view': ['F01', 'F04'],
            'books.view': ['F03'],
            'subjects.view': ['F03'],
            'cash.view': ['F05'],
            'reports.view': ['F05', 'F06'],
            'projects.view': ['B01'],
            'customers.view': ['B02'],
            'master.view': ['B01', 'B02'],
            'content.view': ['S01', 'S02'],
            'calendar.view': ['S03'],
            'notices.view': ['S04'],
            'feedback.view': ['S05'],
            'system.groups.view': ['A01'],
            'system.users.view': ['A02'],
            'activity.view': ['A03']
          }
          for (const [key, ids] of Object.entries(pagesByAction)) if (has(key)) pages.push(...ids)
          return {
            ...user,
            permissionVersion: authorizationVersion(user),
            availablePages: [...new Set(pages)]
          }
        })
        api.post('/session/logout', async (req, reply) => {
          await db.query('DELETE FROM admin_sessions WHERE token_hash=$1', [digest(owner(req))])
          reply.header('Set-Cookie', cookie + '=' + cookieAttrs + '; Max-Age=0')
          return { ok: true }
        })
        if (v2) {
          registerAdminHr(api, db, (req) => identities.get(req)!, true)
          registerEmployment(api,db)
          registerEmployeeProfile(api,db,req=>identities.get(req)!,true)
          registerAdminAttendance(api,db,req=>identities.get(req)!,true)
          registerPeopleRecords(api,db,req=>identities.get(req)!,true)
          registerAdminExtras(api, db, (req) => identities.get(req)!)
          registerCashbook(api, db, (req) => identities.get(req)!)
          registerResources(api, db, (req) => identities.get(req)!)
        } else {
          registerEmployeeProfile(api, db, (req) => identities.get(req)!)
          registerDashboard(api, db, (req) => identities.get(req)!)
          registerPayroll(api, db, (req) => identities.get(req)!.id)
          registerFinance(api, db, (req) => identities.get(req)!)
          registerPeopleRecords(api, db, (req) => identities.get(req)!)
          registerAdminAttendance(api, db, (req) => identities.get(req)!)
          registerAdminHr(api, db, (req) => identities.get(req)!)
        }
        registerAdminGroups(api, db, (req) => identities.get(req)!)
        registerAdminAssignments(api, db, (req) => identities.get(req)!)
        function companies(req: FastifyRequest) {
          const ids = identities
            .get(req)!
            .grants.filter((g) => g.permission === 'system.users.view')
            .map((g) => g.companyId)
          if (!ids.length) throw new ApiError(403, '缺少使用者帳號查看權')
          return ids
        }
        const select = `SELECT a.id,a.login,coalesce(a.display_name,a.login) AS "displayName",a.standing,a.enabled,a.version,a.company_id AS "companyId",a.employee_id AS "employeeId",c.name AS company,
      EXISTS(SELECT 1 FROM outbox_events o WHERE o.kind='admin.transfer' AND o.record_id=a.id::text AND o.delivered_at IS NULL) AS "transferPending",
      d.name AS department FROM admin_accounts a JOIN companies c ON c.id=a.company_id
      LEFT JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id LEFT JOIN departments d ON d.id=e.department_id`
        api.get('/users', async (req) => {
          const ids = companies(req)
          const { page, pageSize, search, keyword, companyId, status } = paging
            .extend({
              search: z.string().trim().max(120).default(''),
              keyword: z.string().trim().max(120).optional(),
              companyId: idSchema.optional(),
              status: z.enum(['enabled', 'disabled']).optional()
            })
            .parse(req.query)
          const where =
            " WHERE a.company_id=ANY($1::int[]) AND concat_ws(' ',a.login,a.display_name) ILIKE '%' || $2 || '%' AND ($3::int IS NULL OR a.company_id=$3) AND ($4::boolean IS NULL OR a.enabled=$4)"
          const [count] = await db.query<{ n: number }>(
            'SELECT count(*)::int AS n FROM admin_accounts a' + where,
            [ids, keyword ?? search, companyId ?? null, status ? status === 'enabled' : null]
          )
          const items = await db.query(select + where + ' ORDER BY a.id LIMIT $5 OFFSET $6', [
            ids,
            keyword ?? search,
            companyId ?? null,
            status ? status === 'enabled' : null,
            pageSize,
            (page - 1) * pageSize
          ])
          return { items, page, pageSize, total: count!.n }
        })
        api.get('/users/:id', async (req) => {
          const [row] = await db.query(select + ' WHERE a.company_id=ANY($1::int[]) AND a.id=$2', [
            companies(req),
            z.coerce
              .number()
              .int()
              .positive()
              .parse((req.params as { id: string }).id)
          ])
          if (!row) throw new ApiError(404, '找不到帳號')
          if(!v2)return row
          const actor=identities.get(req)!
          const allowedActions=actor.grants.filter(g=>g.companyId===row.companyId&&g.permission.startsWith('system.users.')).map(g=>g.permission.slice('system.users.'.length))
            .filter(k=> k==='view'||k==='assign'||(k!=='create' && actor.id!==row.id && !(row.standing && k==='status')))
          return {...row,allowedActions}
        })
        async function changeAccess(req: FastifyRequest, mode?: string) {
          if (mode) {
            const payload = z
              .strictObject({
                version: idSchema,
                reason: z.string(),
                ...(mode === 'reset-password' ? { password: z.string() } : {})
              })
              .parse(req.body)
            req.body = {
              ...payload,
              ...(mode === 'reset-password'
                ? { action: 'reset' }
                : { action: 'status', enabled: mode === 'enable' })
            }
          }
          const actor = identities.get(req)!
          const id = z.coerce
            .number()
            .int()
            .positive()
            .parse((req.params as { id: string }).id)
          const common = {
            version: z.number().int().positive(),
            reason: z.string().trim().min(1).max(500)
          }
          const data = z
            .discriminatedUnion('action', [
              z.strictObject({ ...common, action: z.literal('status'), enabled: z.boolean() }),
              z.strictObject({
                ...common,
                action: z.literal('reset'),
                password: z.string().min(12).max(128)
              })
            ])
            .parse(req.body)
          if (id === actor.id) throw new ApiError(403, '請由其他管理員維護此帳號')
          return adminWrite(db, req, async (tx, user) => {
            const [target] = await tx.query<{
              standing: boolean
              requires_reassignment: boolean
              independent_reset_required: boolean
              employee_id: string | null
              company_id: number
              enabled: boolean
              version: number
              password_hash: string
            }>(
              'SELECT company_id,enabled,version,password_hash,standing,employee_id,requires_reassignment,independent_reset_required FROM admin_accounts WHERE id=$1 FOR UPDATE',
              [id]
            )
            const can = (company: number, permission: string) =>
              user.grants.some((g) => g.companyId === company && g.permission === permission)
            if (!target || !can(target.company_id, 'system.users.view'))
              throw new ApiError(404, '找不到帳號')
            if (target.standing && data.action === 'status')
              throw new ApiError(409, '請先完成常備帳號交接')
            const permission = 'system.users.' + data.action
            const scopes = await tx.query<{ company_id: number; permission: string | null }>(
              `SELECT DISTINCT a.company_id,p.permission
            FROM admin_group_assignments a JOIN permission_groups g ON a.group_id=g.id
            LEFT JOIN group_permissions p ON p.group_id=g.id WHERE a.enabled AND a.account_id=$1`,
              [id]
            )
            if (
              !can(target.company_id, permission) ||
              scopes.some(
                (s) =>
                  !can(s.company_id, permission) ||
                  (s.permission !== null && !can(s.company_id, s.permission))
              )
            )
              throw new ApiError(403, '權限不足以維護此帳號及其指派')
            if (target.version !== data.version) throw new ApiError(409, '帳號已異動，請重新整理')
            if(mode==='retain'){
              if(!can(target.company_id,'system.users.assign') || !target.enabled)
                throw new ApiError(403,'需要帳號指派及啟停權限')
              const closed=await tx.query("UPDATE outbox_events SET delivered_at=now() WHERE kind='admin.transfer' AND record_id=$1 AND delivered_at IS NULL RETURNING id",[String(id)])
              if(!closed.length)throw new ApiError(409,'已無待處理的轉任')
              await tx.query('UPDATE admin_accounts SET version=version+1 WHERE id=$1',[id])
              await tx.query("INSERT INTO audit_events(actor,action,entity_type,entity_id,reason) VALUES($1,'retain','admin_account',$2,$3)",['admin:'+user.id,String(id),data.reason])
              return {ok:true}
            }
            if (data.action === 'status') {
              if(data.enabled && target.independent_reset_required)
                throw new ApiError(409,'解除連結後須先重設獨立的管理員密碼')
              if(!data.enabled)await tx.query("UPDATE outbox_events SET delivered_at=now() WHERE kind='admin.transfer' AND record_id=$1 AND delivered_at IS NULL",[String(id)])
              if (
                data.enabled &&
                target.requires_reassignment &&
                !(
                  await tx.query(
                    'SELECT 1 FROM admin_group_assignments a JOIN permission_groups g ON g.id=a.group_id WHERE a.account_id=$1 AND a.enabled AND g.enabled',
                    [id]
                  )
                ).length
              )
                throw new ApiError(409, '須先重新指派權限')
              if (
                data.enabled &&
                target.employee_id &&
                !(
                  await tx.query(
                    "SELECT 1 FROM employees WHERE id=$1 AND status='active' FOR SHARE",
                    [target.employee_id]
                  )
                ).length
              )
                throw new ApiError(409, '連結員工尚未復職')
              if (target.enabled === data.enabled) throw new ApiError(409, '帳號已是此狀態')
              await tx.query(
                'UPDATE admin_accounts SET enabled=$2,requires_reassignment=false,version=version+1 WHERE id=$1',
                [id, data.enabled]
              )
            } else {
              if (await matchesPassword(data.password, target.password_hash))
                throw new ApiError(422, '新密碼須與目前密碼不同')
              await tx.query(
                'UPDATE admin_accounts SET password_hash=$2,failures=0,locked_until=NULL,independent_reset_required=false,version=version+1 WHERE id=$1',
                [id, await passwordHash(data.password)]
              )
            }
            const action =
              data.action === 'reset' ? 'reset_password' : data.enabled ? 'enable' : 'disable'
            await tx.query(
              `INSERT INTO audit_events(actor,action,entity_type,entity_id,before_summary,after_summary,reason)
            VALUES($1,$2,'admin_account',$3,$4,$5,$6)`,
              [
                'admin:' + actor.id,
                action,
                String(id),
                JSON.stringify({ enabled: target.enabled, version: data.version }),
                JSON.stringify({
                  enabled: data.action === 'status' ? data.enabled : target.enabled,
                  version: data.version + 1
                }),
                data.reason
              ]
            )
            return { ok: true }
          })
        }
        if (v2)
          for (const action of ['enable', 'disable', 'reset-password','retain'])
            api.post('/users/:id/' + action, (req) => changeAccess(req, action))
        else api.patch('/users/:id/access', (req) => changeAccess(req))
        api.post('/users', async (req, reply) => {
          const identity = identities.get(req)!
          const data = z
            .strictObject({
              login: loginInput,
              password: z.string().min(12).max(128),
              companyId: idSchema,
              displayName: z.string().trim().min(1).max(120).optional(),
              employeeId: z.string().trim().min(1).max(32).nullable().default(null),
              enabled: z.boolean().default(true)
            })
            .parse(req.body)
          if (
            !companies(req).includes(data.companyId) ||
            !identity.grants.some(
              (g) => g.permission === 'system.users.create' && g.companyId === data.companyId
            )
          )
            throw new ApiError(403, '缺少該公司的帳號建立權')
          if (v2 && data.employeeId !== null)
            throw new ApiError(422, '後台帳號須獨立建立，不可連結員工')
          const hash = await passwordHash(data.password)
          const user = await adminWrite(db, req, async (tx, current) => {
            for (const permission of ['system.users.view', 'system.users.create'])
              if (
                !current.grants.some(
                  (g) => g.permission === permission && g.companyId === data.companyId
                )
              )
                throw new ApiError(403, '帳號建立權限已異動')
            if (
              !(
                await tx.query(
                  "SELECT id FROM companies WHERE id=$1 AND status='active' FOR SHARE",
                  [data.companyId]
                )
              ).length
            )
              throw new ApiError(422, '請選擇有效公司')
            if (
              data.employeeId &&
              !(
                await tx.query(
                  "SELECT id FROM employees WHERE id=$1 AND company_id=$2 AND status='active' FOR SHARE",
                  [data.employeeId, data.companyId]
                )
              ).length
            )
              throw new ApiError(422, '連結員工須屬於所選公司')
            const [created] = await tx.query<{ id: number }>(
              `INSERT INTO admin_accounts(login,password_hash,company_id,employee_id,enabled,display_name)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
              [
                data.login,
                hash,
                data.companyId,
                data.employeeId,
                data.enabled,
                data.displayName ?? data.login
              ]
            )
            if (!created) throw new ApiError(409, '後台登入帳號已存在或員工已連結')
            await tx.query(
              `INSERT INTO audit_events(actor,action,entity_type,entity_id,after_summary)
          VALUES($1,'create','admin_account',$2,$3::jsonb)`,
              [
                'admin:' + identity.id,
                String(created.id),
                JSON.stringify({
                  login: data.login,
                  companyId: data.companyId,
                  employeeId: data.employeeId,
                  enabled: data.enabled
                })
              ]
            )
            return created
          })
          reply.code(201)
          return user
        })
      },
      { prefix }
    )
}
