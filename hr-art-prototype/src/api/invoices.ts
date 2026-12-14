import { z } from 'zod'
const named = z.object({ id: z.number(), name: z.string() })
const template = z.object({ name: z.string(), version: z.number(), title: z.string() })
export const invoiceOptions = z.object({
  accounts: z.array(
    named.extend({ company_id: z.number(), currency: z.string(), departments: z.array(z.number()) })
  ),
  departments: z.array(
    named.extend({ company_id: z.number(), company: z.string(), editable: z.boolean() })
  ),
  customers: z.array(named.extend({ company_id: z.number(), billing_name: z.string() })),
  templates: z.array(template.extend({ id: z.number() }))
})
export const invoiceRow = z.object({
  id: z.number(),
  version: z.number(),
  company_id: z.number(),
  department_id: z.number(),
  total: z.string(),
  outstanding: z.string().nullable(),
  posted: z.string().nullable()
})
export const invoiceList = z.object({
  items: z.array(
    invoiceRow.extend({ customer: z.string(), department: z.string(), currency: z.string() })
  ),
  total: z.number()
})
export const invoiceContent = z.object({
  accountId: z.number().nullable(),
  accountName: z.string().nullable(),
  templateId: z.number(),
  customerId: z.number(),
  departmentId: z.number(),
  billingName: z.string(),
  start: z.string(),
  end: z.string(),
  currency: z.string(),
  instructions: z.string(),
  template,
  company: z.string(),
  department: z.string(),
  lines: z.array(
    z.object({
      description: z.string(),
      quantity: z.string(),
      unitPrice: z.string(),
      amount: z.string()
    })
  )
})
export const invoicePreview=invoiceRow.pick({id:true,version:true,total:true}).extend({content:invoiceContent})
export const invoiceDetail = invoiceRow.extend({
  content: invoiceContent,
  canEdit: z.boolean(),
  canPost: z.boolean(),
  canReceive: z.boolean(),
  receipts: z.array(
    z.object({ id: z.number(), date: z.string(), amount: z.string(), account: z.string() })
  )
})
export const savedInvoice = z.object({ id: z.number(), version: z.number() })
export function invoiceStatus(r: z.infer<typeof invoiceRow>) {
  if (!r.posted) return '草稿'
  if (r.outstanding === '0.00') return '已結清'
  return r.total === r.outstanding ? '待收款' : '部分收款'
}
