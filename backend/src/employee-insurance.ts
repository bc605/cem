import { estimateInsurance } from './insurance-estimate.js'
import { z } from 'zod'
import type { SqlExecutor } from './db.js'
export const bracket = z.object({
  level: z.string().trim().min(1).max(40),
  labor: z.number().int().nonnegative(),
  health: z.number().int().nonnegative(),
  pensionBase: z.number().int().positive(),
  laborBase:z.number().int().positive().optional(), healthBase:z.number().int().positive().optional(),
  advanceRate:z.number().min(0).max(100).optional(),
  employerLabor: z.number().int().nonnegative(),
  employerHealth: z.number().int().nonnegative(),
  employerPension: z.number().int().nonnegative()
})

export type PersonInsurance = {
  premiumModel?: string
  insuranceMode?: string
  bracket?: string
  insuranceGroup?: string
  laborInsurance?: number | null
  healthInsurance?: number | null
  laborBase?: number | null
  healthBase?: number | null
  pensionBase?: number | null
  employerLabor?: number | null
  employerHealth?: number | null
  employerPension?: number | null
  advanceRate?: number | null
}
type Group = { id: number; name: string; starts: string; brackets: z.infer<typeof bracket>[] }
export function insuranceTable(groups:Group[], comp:PersonInsurance, date:string) {
  if (comp.insuranceMode === 'employee') {
    if (!comp.laborBase || !comp.healthBase) return undefined
    if (comp.premiumModel === 'rates') {
      try { comp = {...comp,...estimateInsurance(comp,date)} } catch { return undefined }
    }
    const level = comp.bracket || String(comp.laborBase)
    const parsed = bracket.safeParse({ ...comp, level, labor:comp.laborInsurance, health:comp.healthInsurance,
      laborBase:comp.laborBase ?? undefined, healthBase:comp.healthBase ?? undefined,
      advanceRate:comp.advanceRate ?? undefined })
    if (!parsed.success) return undefined
    return {id:0, name:'員工主檔', starts:'', brackets:[parsed.data]}
  }
  const current = new Map<string,Group>()
  for (const g of groups) if (g.starts<=date) current.set(g.name,g)
  if (comp.insuranceGroup) return current.get(comp.insuranceGroup)
  const matches = [...current.values()].filter(g=>g.brackets.some(b=>b.level===comp.bracket))
  return matches.length===1 ? matches[0] : undefined
}

export function legacyInsuranceVersions(tx: SqlExecutor,date:string) {
  return tx.query<Group>('SELECT id,name,starts::text,brackets FROM insurance_groups WHERE starts<=$1 ORDER BY starts,id',[date])
}
export async function legacyEmployeeAmounts(tx: SqlExecutor, details:PersonInsurance,date:string) {
  if (!details.bracket || details.insuranceMode === 'employee') return {}
  const tier = insuranceTable(await legacyInsuranceVersions(tx,date),details,date)?.brackets.find(b=>b.level===details.bracket)
  if (!tier) return {}
  return { laborInsurance:tier.labor, healthInsurance:tier.health, pensionBase:tier.pensionBase,
    laborBase:tier.laborBase ?? (Number(tier.level) || null), healthBase:tier.healthBase ?? (Number(tier.level) || null),
    employerLabor:tier.employerLabor,employerHealth:tier.employerHealth,employerPension:tier.employerPension,
    advanceRate:tier.advanceRate ?? 0.025 }
}
