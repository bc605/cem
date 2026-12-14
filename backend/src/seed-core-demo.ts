type Unit = {
  id: number
  code: string
  seed_key?: string | null
  name: string
  status: 'active' | 'inactive'
  company_id?: number
  department_id?: number
}

type Employee = {
  id: string
  companyId: number
  departmentId: number
  teamId: number | null
}

export type ApiRequest = <T>(
  method: 'GET' | 'POST', path: string, body?: Record<string, unknown>
) => Promise<T>

export type SeedCounts = { companies: number; departments: number; teams: number; employees: number }

// Use the same validated API as the UI, rather than inserting around hierarchy and audit rules.
export async function seedCoreDemo(request: ApiRequest): Promise<SeedCounts> {
  const created: SeedCounts = { companies: 0, departments: 0, teams: 0, employees: 0 }

  async function ensureUnit(
    path: 'companies' | 'departments' | 'teams',
    code: string, name: string, parent?: { companyId: number } | { departmentId: number }
  ): Promise<Unit> {
    const units = await request<Unit[]>('GET', `/api/v1/${path}`)
    const matching = units.filter(item => (
      path === 'companies' ||
      ('companyId' in (parent ?? {}) && item.company_id === (parent as { companyId: number }).companyId) ||
      ('departmentId' in (parent ?? {}) && item.department_id === (parent as { departmentId: number }).departmentId)
    ))
    const existing = matching.find(item => item.seed_key === code || item.code === code)
    if (existing) {
      if (existing.status !== 'active') throw new Error(`測試資料 ${code} 已停用；不會自動變更既有狀態`)
      return existing
    }
    const unit = await request<Unit>('POST', `/api/v1/${path}`, { name, seedKey: code, ...parent })
    created[path]++
    return unit
  }

  async function ensureEmployee(
    id: string, name: string, companyId: number, departmentId: number,
    teamId: number | null, supervisorId: string | null,
    title: string, employmentStage: 'regular' | 'probation'
  ) {
    const employees = await request<Employee[]>('GET', '/api/v1/employees')
    const existing = employees.find(item => item.id === id)
    if (existing) {
      if (existing.companyId !== companyId || existing.departmentId !== departmentId ||
          existing.teamId !== teamId) {
        throw new Error(`員工編號 ${id} 已用於不同組織；不會覆寫既有資料`)
      }
      return
    }
    await request<Employee>('POST', '/api/v1/employees', {
      id, name, companyId, departmentId, teamId, supervisorId,
      title,
      hireDate: '2026-09-15',
      probationEndDate: employmentStage === 'probation' ? '2027-01-15' : null,
      employmentStage, status: 'active'
    })
    created.employees++
  }

  const company = await ensureUnit('companies', 'DEMO_HIKARI', '【測試】和光數位')
  const operations = await ensureUnit('departments', 'DEMO_OPS', '營運部（測試）', { companyId: company.id })
  const hr = await ensureUnit('departments', 'DEMO_HR', '人資部（測試）', { companyId: company.id })
  const service = await ensureUnit('teams', 'DEMO_SERVICE', '客服組（測試）', { departmentId: operations.id })
  const scheduling = await ensureUnit('teams', 'DEMO_SCHEDULE', '排班組（測試）', { departmentId: operations.id })
  await ensureEmployee('DEMO_MGR', '測試主管', company.id, operations.id, null, null, '測試主管', 'regular')
  await ensureEmployee('DEMO_SERVICE', '測試客服員', company.id, operations.id, service.id, 'DEMO_MGR', '測試專員', 'probation')
  await ensureEmployee('DEMO_SCHED', '測試排班員', company.id, operations.id, scheduling.id, 'DEMO_MGR', '測試專員', 'regular')
  await ensureEmployee('DEMO_HR', '測試人資員', company.id, hr.id, null, null, '測試人資專員', 'regular')
  return created
}
