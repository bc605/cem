import { z } from 'zod'
import { call } from './crm'
const named = z.object({ id: z.number(), name: z.string() })
export const account = named.extend({
  kind:z.enum(['bank','petty']),
  company_id: z.number(),
  currency: z.string(),
  balance: z.string(),
  version: z.number(),
  opened: z.string(),
  departments: z.array(z.number())
})
export const bankOptions = z.object({
  items: z.array(account),
  companies: z.array(named),
  departments: z.array(named.extend({ company_id: z.number() }))
})
const line = z.object({
  id: z.number(),
  direction: z.enum(['in', 'out']),
  reference: z.string(),
  date: z.string(),
  amount: z.string(),
  paymentId: z.number().nullable()
})
const payment = z.object({
  id: z.number(),
  incoming:z.boolean(),transferId:z.number().nullable(),
  claimId: z.number().nullable(),
  invoiceId: z.number().nullable(),
  date: z.string(),
  amount: z.string(),
  lineId: z.number().nullable()
})
export const statement = z.object({
  account,
  canTransfer:z.boolean(),transferDepartments:z.array(named),
  canReconcile: z.boolean(),
  payments: z.array(payment),
  lines: z.array(line),
  history: z.array(
    z.object({
      reference: z.string(),
      paymentId: z.number(),
      actor: z.string(),
      matched: z.string(),
      undone: z.string().nullable(),
      reason: z.string().nullable()
    })
  )
})
export const ledger = z.object({
  entries: z.array(
    z.object({
      id: z.number(),
      date: z.string(),
      kind: z.string(),
      department: z.string(),
      project: z.string().nullable(),
      amount: z.string(),
      debit: z.string(),
      credit: z.string()
    })
  )
})
export const preview = z.object({
  rows: z.array(
    z.object({
      date: z.string(),
      reference: z.string(),
      amount: z.string(),
      duplicate: z.boolean()
    })
  )
})
export function settlementWriter() {
  let signature = '',
    key = ''
  return async function <T>(schema: z.ZodType<T>, path: string, body: unknown) {
    const input = JSON.stringify([path, body])
    if (input !== signature) {
      signature = input
      key = crypto.randomUUID()
    }
    const result = await call(schema, path, 'POST', body, key)
    signature = ''
    return result
  }
}
