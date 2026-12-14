import type { z } from 'zod'
import type { invoicePreview } from '@/api/invoices'

// Render the preview and its downloadable PNG from the same saved document.
export function invoicePages(invoice: z.infer<typeof invoicePreview>): string[] {
  const data = invoice.content,
    pages: HTMLCanvasElement[] = []
  let ctx: CanvasRenderingContext2D,
    y = 0
  function begin() {
    const sheet = document.createElement('canvas')
    sheet.width = 940
    sheet.height = 1260
    ctx = sheet.getContext('2d')!
    pages.push(sheet)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 940, 1260)
    ctx.fillStyle = '#244770'
    ctx.font = 'bold 32px sans-serif'
    ctx.fillText(data.template.title, 48, 78)
    ctx.font = '18px sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText('#' + invoice.id + '   ' + pages.length, 892, 78)
    ctx.textAlign = 'left'
    ctx.fillRect(48, 100, 844, 2)
    y = 148
  }
  function line(text: string, x = 48, width = 844) {
    ctx.font = '19px sans-serif'
    ctx.fillStyle = '#243345'
    let part = ''
    function flush() {
      if (y > 1180) begin()
      ctx.font = '19px sans-serif'
      ctx.fillStyle = '#243345'
      ctx.fillText(part, x, y)
      y += 31
      part = ''
    }
    for (const ch of text) {
      if (ch === '\n') {
        flush()
        continue
      }
      if (ctx.measureText(part + ch).width > width && part) flush()
      part += ch
    }
    flush()
  }
  begin()
  line(data.company + ' ／ ' + data.department)
  line('客戶抬頭　' + data.billingName)
  line('請款期間　' + data.start + ' 至 ' + data.end)
  y += 20
  for (const [idx, item] of data.lines.entries()) {
    if (y > 1110) begin()
    line(idx + 1 + '. ' + item.description)
    line(
      item.quantity + ' × ' + item.unitPrice + '　　' + data.currency + ' ' + item.amount,
      78,
      814
    )
  }
  y += 18
  line('請款總額　' + data.currency + ' ' + invoice.total)
  y += 18
  line('收款資料')
  line(data.instructions)
  return pages.map((sheet) => sheet.toDataURL('image/png'))
}
