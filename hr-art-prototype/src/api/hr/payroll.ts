import { z } from 'zod'
import { request as backendRequest } from './backend-core'
import { adminMode, adminCall } from '../admin'
const base = '/api/v1/payroll/'
function request<T>(schema: z.ZodType<T>, path: string, init?: RequestInit) {
  return adminMode
    ? adminCall(
        schema,
        path.slice('/api/v1/'.length),
        init?.body ? JSON.parse(String(init.body)) : undefined
      )
    : backendRequest(schema, path, init)
}
const ok = z.object({ ok: z.boolean() })
const file = z.object({ id: z.number(), content: z.string() })
const cells = z.record(z.string(), z.union([z.number(), z.string()]))
const changes = z.object({
  fields: cells.default({}),
  addition: z.number(),
  deduction: z.number(),
  bonusLoss: z.number(),
  attendanceDeduction: z.number().nullable(),
  reason: z.string(),
  reviewedAttendance: z.string(),
})
const snapshot = z.object({
  sheet: cells.optional(),
  breakdown: z.record(z.string(), z.number()).optional(),
  id: z.string(),
  name: z.string(),
  company: z.string(),
  department: z.string(),
  team: z.string().nullable().optional(),
  title: z.string(),
  mode: z.string(),
  fixedTransfer: z.number().nullable(),
  corrections: z.array(z.object({ source: z.string(), reason: z.string(), amount: z.number() })),
  days: z.number(),
  gross: z.number(),
  deducted: z.number(),
  net: z.number(),
  cash: z.number(),
  transfer: z.number(),
  employer: z.number(),
  issues: z.string().array(),
  exceptions: z.string().array(),
  attendanceHash: z.string(),
  attendanceSuggested: z.number(),
  items: z.record(z.string(), z.number()),
  reason: z.string(),
  intervals: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      version: z.string(),
      stage: z.string(),
      salary: z.number(),
      insurance: z.string(),
    })
  ),
  leaveItems: z.array(
    z.object({ date: z.string(), name: z.string(), minutes: z.number(), amount: z.number() })
  ),
})
const line = z.object({
  cashPaid: z.boolean().default(false),
  snapshot,
  remaining: z.number(),
  applied: z.array(z.object({ target: z.string(), amount: z.number() })),
  currentHash: z.string(),
  hash: z.string(),
  changed: z.boolean(),
  delta: z.number(),
  settled: z.boolean(),
  transferStatus: z.string(),
  adjustments: changes,
})
const batch = z.object({
  id: z.number(),
  date: z.string(),
  total: z.number(),
  actor: z.string(),
  at: z.string(),
  transfers: z.array(z.object({ id: z.string(), amount: z.number(), status: z.string() })),
})
export type PayrollLine = z.infer<typeof line>
export type Batch = z.infer<typeof batch>
const body = (v: unknown) => ({ method: 'POST', body: JSON.stringify(v) })
const slip = z.object({
  gross: z.number().optional(),
  company: z.string().optional(),
  companyCost: z.number().nullish(),
  month: z.string(),
  code: z.string(),
  name: z.string(),
  hire: z.string(),
  paid: z.string(),
  start: z.string(),
  end: z.string(),
  overtime: z.number(),
  personal: z.number(),
  sick: z.number(),
  late: z.number(),
  net: z.number(),
  transfer: z.number(),
  cash: z.number(),
  deducted: z.number(),
  earnings: z.record(z.string(), z.number()),
  deductions: z.record(z.string(), z.number()),
})
export type Payslip = z.infer<typeof slip>
const section = z.object({
  name: z.string(),
  columns: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      kind: z.enum(['number', 'text', 'date']),
      source: z.string().optional(),
    })
  ),
})
export type SheetSection = z.infer<typeof section>
export const payroll = {
  layout: () => request(section.array(), base + 'layout'),
  publication: (month: string) =>
    request(
      z.object({ day: z.number(), defaultDay: z.number(), date: z.string() }),
      base + 'publication?month=' + month
    ),
  slips: (id: string) =>
    adminMode
      ? adminCall(
          z.object({ currentMonth: z.string(), slips: slip.array() }),
          'hr/employees/' + encodeURIComponent(id) + '/slips'
        )
      : request(
          z.object({ currentMonth: z.string(), slips: slip.array() }),
          base + 'employees/' + encodeURIComponent(id) + '/slips'
        ),
  preview: (v: unknown) => request(snapshot, base + 'preview', body(v)),
  month: (m: string, confirmed = false) =>
    request(line.array(), base + 'month?month=' + m + (confirmed ? '&confirmed=1' : '')),
  batches: (m: string) => request(batch.array(), base + 'batches?month=' + m),
  revisions: (m: string, id: string) =>
    request(
      z.object({ snapshot, reason: z.string(), at: z.string(), actor: z.string() }).array(),
      base + 'revisions?month=' + m + '&id=' + encodeURIComponent(id)
    ),
  save: (
    action:
      | 'recalculate'
      | 'run'
      | 'reopen'
      | 'settle'
      | 'receipt'
      | 'corrections'
      | 'publication'
      | 'cash-receipt',
    v: unknown
  ) => request(ok, base + action, body(v)),
  export: (v: unknown) => request(file, base + 'export', body(v)),
  download: (id: number) => request(file, base + 'file/' + id),
}
export function downloadBatch(data: z.infer<typeof file>, month: string) {
  const bytes = Uint8Array.from(atob(data.content), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(
    new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  )
  const a = document.createElement('a')
  a.href = url
  a.download = '元大薪轉明細_' + month + '_' + data.id + '.xlsx'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
