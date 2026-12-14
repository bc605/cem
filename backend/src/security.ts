import { timingSafeEqual } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { ApiError } from './errors.js'

import { sessionPrincipal, type Principal } from './access-policy.js'
export { bindSession, authorizeRoute, type Permission, type Principal } from './access-policy.js'

export const separateAdminIdentity = () => process.env.APP_ENV === 'production' || process.env.AUTH_MODE === 'admin'

export function principal(request: FastifyRequest): Principal {
  const session = sessionPrincipal(request)
  if (session) return session
  const environment = process.env.APP_ENV ?? 'development'
  if (separateAdminIdentity() || process.env.AUTH_MODE === 'employee' || (environment !== 'development' && environment !== 'test')) {
    throw new ApiError(401, '請先登入')
  }
  const expected = process.env.DEV_API_TOKEN ?? ''
  if (expected.length < 24) throw new ApiError(503, '請先設定至少 24 字元的 DEV_API_TOKEN')
  const provided = request.headers.authorization?.replace(/^Bearer /i, '') ?? ''
  const left = Buffer.from(provided)
  const right = Buffer.from(expected)
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new ApiError(401, '開發權杖無效')
  }
  return { actor: 'local-dev-admin', role: 'dev-admin' }
}
