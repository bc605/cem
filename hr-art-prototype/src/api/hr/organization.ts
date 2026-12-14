import type { Employee, HrState, OrganizationType, OrganizationUnit } from '@/types/hr'

export type OrganizationInput = Omit<OrganizationUnit, 'id'> & { id?: string }

export type OrganizationTreeNode = {
  unit: OrganizationUnit
  directCount: number
  totalCount: number
  children: OrganizationTreeNode[]
}

export type OrganizationTreeOptions = {
  companyId?: string
  keyword?: string
  includeInactive?: boolean
}

export function unitEmployees(state: HrState, unit: OrganizationUnit): Employee[] {
  return state.employees.filter((employee) => {
    if (employee.status === '離職') return false
    if (unit.type === 'company') return employee.companyId === unit.id
    if (unit.type === 'department') return employee.departmentId === unit.id
    return employee.teamId === unit.id
  })
}

export function organizationHeadcount(state: HrState, unit: OrganizationUnit) {
  const activeEmployees = state.employees.filter((employee) => employee.status !== '離職')
  const direct = activeEmployees.filter((employee) => {
    if (unit.type === 'company') return employee.companyId === unit.id && !employee.departmentId
    if (unit.type === 'department') return employee.departmentId === unit.id && !employee.teamId
    return employee.teamId === unit.id
  })
  const departmentIds = new Set([unit.id])
  if(unit.type==='department'){
    const pending=[unit.id]
    while(pending.length){
      const parent=pending.pop()!
      for(const d of state.organizations)if(d.parentDepartmentId===parent && !departmentIds.has(d.id)){
        pending.push(d.id)
        departmentIds.add(d.id)
      }
    }
  }
  const total = unit.type==='department' ? activeEmployees.filter(e=>departmentIds.has(e.departmentId)) : unitEmployees(state, unit)
  return { directCount: direct.length, totalCount: total.length }
}

export function buildOrganizationTree(
  state: HrState,
  options: OrganizationTreeOptions = {}
): OrganizationTreeNode[] {
  const keyword = options.keyword?.trim().toLocaleLowerCase('zh-Hant') || ''
  const visibleUnits = state.organizations.filter(
    (unit) => options.includeInactive || unit.status === '啟用'
  )
  const byParent = new Map<string, OrganizationUnit[]>()
  for (const unit of visibleUnits) {
    const parent = unit.parentDepartmentId || unit.parentId
    const siblings = byParent.get(parent) || []
    siblings.push(unit)
    byParent.set(parent, siblings)
  }
  for (const siblings of byParent.values()) siblings.sort((a, b) => a.order - b.order)

  const makeNode = (
    unit: OrganizationUnit,
    ancestorMatched = false
  ): OrganizationTreeNode | null => {
    const selfMatched = `${unit.code} ${unit.name}`.toLocaleLowerCase('zh-Hant').includes(keyword)
    const children = (byParent.get(unit.id) || [])
      .map((child) => makeNode(child, ancestorMatched || selfMatched))
      .filter((child): child is OrganizationTreeNode => child !== null)
    if (keyword && !ancestorMatched && !selfMatched && children.length === 0) return null
    return { unit, ...organizationHeadcount(state, unit), children }
  }

  return (byParent.get('') || [])
    .filter((company) => !options.companyId || company.id === options.companyId)
    .map((company) => makeNode(company))
    .filter((node): node is OrganizationTreeNode => node !== null)
}

export function organizationManagementTarget(unit: OrganizationUnit) {
  const names = { company: 'HrCompanies', department: 'HrDepartments', team: 'HrTeams' } as const
  return { name: names[unit.type], query: { q: unit.code } }
}

function assertParent(state: HrState, type: OrganizationType, parentId: string) {
  if (type === 'company') {
    if (parentId) throw Error('公司不可隸屬其他組織')
    return
  }
  const expected = type === 'department' ? 'company' : 'department'
  if (!state.organizations.some((unit) => unit.id === parentId && unit.type === expected))
    throw Error(type === 'department' ? '部門必須隸屬公司' : '組別必須隸屬部門')
}

export const organizationRepository = {
  save(state: HrState, input: OrganizationInput) {
    if (!input.code.trim() || !input.name.trim()) throw Error('代碼與名稱為必填')
    if (!/^[A-Za-z0-9_-]+$/.test(input.code)) throw Error('代碼僅允許英數、底線與連字號')
    assertParent(state, input.type, input.parentId)
    if (state.organizations.some((unit) => unit.code === input.code && unit.id !== input.id))
      throw Error('組織代碼不可重複')
    const existing = input.id ? state.organizations.find((unit) => unit.id === input.id) : undefined
    if (existing) Object.assign(existing, input)
    else state.organizations.push({ ...input, id: crypto.randomUUID() })
  },
  disable(state: HrState, id: string) {
    const unit = state.organizations.find((item) => item.id === id)
    if (!unit || unit.status === '停用') throw Error('組織不存在或已停用')
    unit.status = '停用'
    unit.inactiveFrom = new Date().toISOString().slice(0, 10)
  }
}
