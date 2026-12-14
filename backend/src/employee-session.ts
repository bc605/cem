import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from './db.js'
import { ApiError, sendError } from './errors.js'
import { permissions, scope } from './access-policy.js'
import { authorizeRoute, bindSession, principal, separateAdminIdentity, type Permission } from './security.js'

const derive = promisify(scrypt)
const cookieName = '__Host-hr_session'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const fakeHash = '0'.repeat(32) + ':' + '0'.repeat(128)
const password = z.string().min(12).max(128)

export async function passwordHash(value: string) {
  password.parse(value)
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + ((await derive(value, salt, 64)) as Buffer).toString('hex')
}
export async function matchesPassword(value: string, hash: string) {
  const [salt, key] = hash.split(':')
  if (!salt || !key || key.length !== 128) return false
  return timingSafeEqual((await derive(value, salt, 64)) as Buffer, Buffer.from(key, 'hex'))
}
function token(req: FastifyRequest) {
  return (
    req.headers.cookie
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1) ?? ''
  )
}
const activeEmployee =
  "e.status IN ('active','on_leave') AND e.hire_date <= (now() AT TIME ZONE 'Asia/Taipei')::date"
export function registerSessions(app: FastifyInstance, db: Database) {
  const attempts = new Map<string, { count: number; until: number }>()
  app.addHook('preHandler', async (req, reply) => {
    const path = req.routeOptions.url
    // The encapsulated admin plugin verifies its own cookie on every protected route.
    if (!path?.startsWith('/api/') || path.startsWith('/api/v1/admin/') || path.startsWith('/api/v2/admin/')) return
    const local =
      ['development', 'test'].includes(process.env.APP_ENV ?? 'development') &&
      process.env.AUTH_MODE !== 'employee' && !separateAdminIdentity()
    if (local && !token(req) && path !== '/api/v1/session/login') return
    try {
      reply.header('Cache-Control', 'private, no-store')
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
        (req.headers['x-hr-request'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site')
      ) {
        throw new ApiError(403, '請從系統頁面送出操作')
      }
      if (path === '/api/v1/session/login') return
      const [person] = await db.query<{
        id: string
        name: string
        company: number
        team: number | null
        onLeave:boolean;leader: boolean
      }>(
        `
        SELECT e.id,e.name,e.company_id AS company,e.team_id AS team,(e.status='on_leave') AS "onLeave", (e.status='active' AND e.is_team_leader) AS leader
        FROM employee_sessions s JOIN employee_credentials c USING(employee_id)
        JOIN employees e ON e.id=s.employee_id
        WHERE s.token_hash=$1 AND s.expires_at>now() AND c.enabled AND ${activeEmployee}`,
        [digest(token(req))]
      )
      if (!person) throw new ApiError(401, '請先登入或重新登入')
      if(person.onLeave && !['GET','HEAD'].includes(req.method) && path!=='/api/v1/session/logout')throw new ApiError(403,'留停期間限查詢')
      const grants = person.onLeave||separateAdminIdentity() ? [] : await db.query<{ permission: Permission; id: string }>(
        `
        SELECT DISTINCT g.permission,e.id FROM employee_access_grants g
        JOIN employees e ON e.company_id=g.company_id AND (g.department_id IS NULL OR e.department_id=g.department_id)
        WHERE g.employee_id=$1`,
        [person.id]
      )
      const team =
        person.leader && person.team != null
          ? await db.query<{ id: string }>(
              'SELECT id FROM employees WHERE team_id=$1 AND company_id=$2',
              [person.team, person.company]
            )
          : []
      bindSession(
        req,
        person,
        grants,
        team.map((x) => x.id)
      )
      await authorizeRoute(req, db)
    } catch (e) {
      return sendError(reply, e)
    }
  })
  app.post('/api/v1/session/login', async (req, reply) => {
    try {
      reply.header('Cache-Control', 'no-store')
      const input = z
        .object({ email: z.email().max(254), password: z.string().min(1).max(128) })
        .parse(req.body)
      const now = Date.now()
      for (const [ip, a] of attempts) if (a.until <= now) attempts.delete(ip)
      const a = attempts.get(req.ip) ?? { count: 0, until: now + 600_000 }
      if (++a.count > 60) throw new ApiError(429, '登入嘗試過多，請稍後再試')
      attempts.set(req.ip, a)
      const raw = randomBytes(32).toString('hex')
      const success = await db.transaction(async (tx) => {
        const [c] = await tx.query<{ id: string; hash: string; locked: boolean }>(
          `
          SELECT e.id,c.password_hash AS hash,coalesce(c.locked_until>now(),false) AS locked
          FROM employees e JOIN employee_credentials c ON c.employee_id=e.id
          WHERE lower(trim(e.email))=$1 AND c.enabled AND ${activeEmployee} FOR UPDATE OF c`,
          [input.email.toLowerCase()]
        )
        if (c?.locked) return false
        const valid = await matchesPassword(input.password, c?.hash ?? fakeHash)
        if (!valid || !c) {
          if (c)
            await tx.query(
              `UPDATE employee_credentials SET failures=(failures+1)%5,
            locked_until=CASE WHEN failures>=4 THEN now()+interval '15 minutes' END WHERE employee_id=$1`,
              [c.id]
            )
          return false
        }
        await tx.query(
          'UPDATE employee_credentials SET failures=0,locked_until=NULL WHERE employee_id=$1',
          [c.id]
        )
        await tx.query('DELETE FROM employee_sessions WHERE expires_at<=now() OR token_hash=$1', [
          digest(token(req))
        ])
        await tx.query("INSERT INTO employee_sessions VALUES ($1,$2,now()+interval '8 hours')", [
          digest(raw),
          c.id
        ])
        return true
      })
      if (!success) throw new ApiError(401, '登入失敗，請核對公司信箱與密碼或聯絡管理員')
      reply.header(
        'Set-Cookie',
        cookieName + '=' + raw + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800'
      )
      return { ok: true }
    } catch (e) {
      return sendError(reply, e)
    }
  })
  app.get('/api/v1/session/schedule-candidates', async (req, reply) => {
    try {
      const ids = scope(req, 'schedule.publish')
      if (!ids?.length) throw new ApiError(403, '無排班權限')
      return db.query(
        `SELECT a.employee_id AS id,e.name,a.starts::text AS starts,a.ends::text AS ends
        FROM attendance_assignments a JOIN employees e ON e.id=a.employee_id JOIN attendance_settings d ON d.id=a.duty_id
        WHERE a.employee_id=ANY($1::text[]) AND d.status='published' AND d.config->>'mode'='scheduled'
        ORDER BY e.id,a.starts`,
        [ids]
      )
    } catch (e) {
      return sendError(reply, e)
    }
  })
  app.get('/api/v1/session/team', async (req, reply) => {
    try {
      const session = principal(req).session
      if (!session?.leader) throw new ApiError(403, '僅組長可查詢我的組員')
      const ids = session.team
      return db.query('SELECT id,name FROM employees WHERE id=ANY($1::text[]) ORDER BY id', [ids])
    } catch (e) {
      return sendError(reply, e)
    }
  })
  app.get('/api/v1/session', async (req, reply) => {
    try {
      const p = principal(req)
      if (!p.session) throw new ApiError(401, '請使用員工帳號登入')
      const businessGrants=separateAdminIdentity() ? [] : await db.query<{permission:Permission}>(`
        SELECT DISTINCT g.permission FROM employee_access_grants g
        WHERE g.employee_id=$1 AND (
          (g.permission IN ('master.view','master.manage') AND g.department_id IS NULL AND EXISTS (
            SELECT 1 FROM employee_access_grants v WHERE v.employee_id=g.employee_id AND v.company_id=g.company_id AND v.department_id IS NULL AND v.permission='master.view'))
          OR g.permission='expense.view'
          OR (g.permission IN ('expense.return','expense.approve') AND EXISTS (
            SELECT 1 FROM employee_access_grants v WHERE v.employee_id=g.employee_id AND v.company_id=g.company_id AND v.permission='expense.view'
            AND (v.department_id IS NULL OR g.department_id IS NULL OR v.department_id=g.department_id))))`,[p.actor])
      return {
        id: p.actor,
        name: p.session.name,
        permissions: [...permissions.filter((key) => !key.startsWith('expense.') && !key.startsWith('master.') && scope(req,key)?.length), ...businessGrants.map(g=>g.permission)],
        scheduled: !!(await db.query(`SELECT 1 FROM attendance_assignments a JOIN attendance_settings d ON a.duty_id=d.id WHERE a.employee_id=$1 AND d.status='published' AND d.config->>'mode'='scheduled' AND greatest(a.starts,d.starts)<=date_trunc('month',now() AT TIME ZONE 'Asia/Taipei')+interval '2 months - 1 day' AND least(a.ends,d.ends,'infinity'::date)>=(now() AT TIME ZONE 'Asia/Taipei')::date LIMIT 1`,[p.actor])).length,
        leader: p.session.leader
      }
    } catch (e) {
      return sendError(reply, e)
    }
  })
  app.post('/api/v1/session/logout', async (req, reply) => {
    await db.query('DELETE FROM employee_sessions WHERE token_hash=$1', [digest(token(req))])
    reply.header(
      'Set-Cookie',
      cookieName + '=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'
    )
    return { ok: true }
  })
}
