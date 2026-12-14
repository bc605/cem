import type { SqlExecutor } from './db.js'
import { adjacentMonth, type PayrollResult } from './payroll-calc.js'
import { taipeiDate } from './probation.js'

export function publicationDate(month: string, day: number) {
  const next = adjacentMonth(month, 1)
  const last = new Date(Date.parse(adjacentMonth(next, 1) + '-01') - 86400000).getUTCDate()
  return next + '-' + String(Math.min(day, last)).padStart(2, '0')
}
export async function publishedSlips(db: SqlExecutor, id: string, today = taipeiDate(),adminId?:number) {
  const rows = await db.query<{
    month: string
    release_day: number
    settled: PayrollResult
    paid: string
  }>(
    `SELECT l.month,p.release_day,l.settled,coalesce(greatest(b.pay_date,l.cash_paid_on),(l.settled_at AT TIME ZONE 'Asia/Taipei')::date)::text AS paid
   FROM payroll_lines l JOIN payroll_periods p ON p.month=l.month
   LEFT JOIN payroll_transfers t ON t.month=l.month AND t.employee_id=l.employee_id AND t.status='paid'
   LEFT JOIN payroll_batches b ON b.id=t.batch_id
   WHERE l.employee_id=$1 AND l.settled IS NOT NULL
   AND ((l.settled->>'transfer')::numeric=0 OR b.pay_date <= $2::date)
   AND ((l.settled->>'cash')::numeric=0 OR l.cash_paid_on <= $2::date)
   AND ($3::int IS NULL OR NOT EXISTS(
     SELECT 1 FROM employment_terms h WHERE h.employee_id=l.employee_id
     AND h.from_date<(l.month||'-01')::date+interval '1 month'
     AND coalesce(h.until_exclusive,'infinity'::date)>(l.month||'-01')::date AND NOT EXISTS(
       SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$3 AND g.company_id=h.company_id
       AND ((g.permission='payroll.view' AND (g.department_id IS NULL OR g.department_id=h.department_id))
       OR (g.permission='payroll.full' AND g.department_id IS NULL)))))
   ORDER BY l.month DESC`,
    [id, today,adminId??null]
  )
  return rows
    .filter((r) => publicationDate(r.month, r.release_day) <= today)
    .map(({ month, settled: s, paid }) => {
      const c = s.sheet ?? {},
        b = s.breakdown
      // Return only the fields printed on an employee's slip.
      return {
        month,
        code: String(c.A ?? s.id),
        name: String(c.B ?? s.name),
        hire: String(c.F ?? ''),
        paid,
        start: month + '-01',
        end: new Date(Date.parse(adjacentMonth(month, 1) + '-01') - 86400000)
          .toISOString()
          .slice(0, 10),
        overtime: Number(c.AX ?? 0),
        personal:
          s.personalHours ??
          s.leaveItems
            .filter((l) => l.category === 'personal')
            .reduce((v, l) => v + l.minutes / 60, 0),
        sick:
          s.sickHours ??
          s.leaveItems
            .filter((l) => ['sick', 'menstrual'].includes(l.category))
            .reduce((v, l) => v + l.minutes / 60, 0),
        late: Number(c.AV ?? 0),
        ...(adminId?{gross:s.gross,company:s.company,companyCost:typeof c.AO==='number'?c.AO:null}:{}),
        net: s.net,
        transfer: s.transfer,
        cash: s.cash,
        deducted: s.deducted,
        earnings: {
          本薪: b?.base ?? s.items.base,
          伙食與交通: b?.allowance ?? s.items.meal + s.items.travel,
          全勤獎金: b?.bonus ?? s.items.bonus,
          特休未休: b?.unused ?? 0,
          生日禮金: b?.birthday ?? 0,
          勞健保補助: b?.subsidy ?? 0,
          加班費: b?.overtimePay ?? 0,
          其他加項: b?.addition ?? s.items.addition,
          本期調整: b?.payAdjustment ?? 0
        },
        deductions: {
          勞保: b?.labor ?? s.items.labor,
          健保: b?.health ?? s.items.health,
          勞退自提: b?.pension ?? s.items.pension,
          請假: b?.leave ?? s.leaveItems.reduce((t, l) => t + l.amount, 0),
          遲到早退: b?.late ?? s.items.timeDeduction,
          缺卡: b?.missed ?? 0,
          其他扣款: b?.other ?? s.items.otherDeduction,
          本期調整: b?.deductAdjustment ?? 0
        }
      }
    })
}
