import type { FastifyReply } from 'fastify'
import { ZodError } from 'zod'

export class ApiError extends Error {
  constructor(public statusCode: number, message: string) { super(message) }
}

export function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof ApiError) return reply.code(error.statusCode).send({
    error: error.message, ...('crmScoped' in reply.request.routeOptions.config
      ? {code:'CRM_'+error.statusCode,message:error.message,requestId:reply.request.id} : {})
  })
  if (error instanceof ZodError) return reply.code(422).send({ error: '欄位驗證失敗', details: error.issues })
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String(error.code)
    if (code === '23505' && 'constraint' in error && error.constraint === 'employee_login_email') return reply.code(409).send({ error: '電子信箱已被其他員工使用' })
    if (code === '23505') return reply.code(409).send({ error: '代碼或員工編號已存在' })
    if (code === '23503' || code === '23514') return reply.code(409).send({ error: '資料仍被參照或不符合資料庫規則' })
  }
  reply.log.error(error)
  return reply.code(500).send({ error: '伺服器處理失敗' })
}
