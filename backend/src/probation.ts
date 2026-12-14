import type { Database } from './db.js'
import { audit } from './audit.js'

export function taipeiDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now)
  const value = (type: string) => parts.find(part => part.type === type)!.value
  return `${value('year')}-${value('month')}-${value('day')}`
}

// Conditional update and audit share one transaction; reruns cannot create duplicate promotions.
export async function confirmProbations(db: Database, asOfDate = taipeiDate()): Promise<number> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) throw new Error('Invalid as-of date')
  const candidates = await db.query<{ id: string }>(
    `SELECT id FROM employees WHERE status='active' AND employment_stage='probation'
     AND probation_end_date IS NOT NULL AND probation_end_date <= $1 ORDER BY id`, [asOfDate])
  let confirmed = 0
  for (const candidate of candidates) {
    const updated = await db.transaction(async tx => {
      const rows = await tx.query<{ id: string; effective: string }>(
        `UPDATE employees SET employment_stage='regular'
         WHERE id=$1 AND status='active' AND employment_stage='probation'
         AND probation_end_date IS NOT NULL AND probation_end_date <= $2 RETURNING id,probation_end_date::text AS effective`,
        [candidate.id, asOfDate])
      if (!rows[0]) return false
      await audit(tx, { actor: 'system:probation', role: 'dev-admin' }, 'auto-confirm', 'employee',
        candidate.id, { employmentStage: 'probation' }, { employmentStage: 'regular' },
        `試用轉正日已到（${asOfDate}）`,rows[0].effective)
      return true
    })
    if (updated) confirmed++
  }
  return confirmed
}
