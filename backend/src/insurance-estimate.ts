import { z } from 'zod'

const base = z.number().int().positive().max(10_000_000)
export const insuranceInputs = z.object({
  laborBase: base, healthBase: base, pensionBase: base,
  accidentBase: base.nullable().optional(),
  accidentRate: z.number().positive().max(100),
  laborShare: z.number().min(0).max(30).default(20),
  healthShare: z.number().min(0).max(40).default(30)
})
export function estimateInsurance(details: unknown, date: string, insuredDays = 30) {
  const p = insuranceInputs.parse(details)
  if (date < '2025-01-01' || date > '2027-12-31') throw new RangeError('此年度尚無核對過的費率，請使用核定金額')
  const laborRate = date < '2027-01-01' ? 11.5 : 12
  const fee = (salary: number, rate: number, share: number) =>
    Math.round(salary * rate * share * insuredDays / 300000)
  return {
    laborInsurance: fee(p.laborBase,laborRate,p.laborShare) + fee(p.laborBase,1,p.laborShare),
    healthInsurance: Math.round(p.healthBase * 517 * p.healthShare / 1000000),
    employerLabor: fee(p.laborBase,laborRate,70) + fee(p.laborBase,1,70)
      + fee(p.accidentBase ?? p.laborBase,p.accidentRate,100),
    employerHealth: Math.round(p.healthBase * 517 * 60 * 156 / 100000000),
    employerPension: fee(p.pensionBase,6,100)
  }
}
