import type { SqlExecutor } from './db.js'
import type { AdminIdentity } from './admin-scope.js'
import { ApiError } from './errors.js'
import { createHash } from 'node:crypto'

export type OrgUnit = {
  id: number
  name: string
  status: string
  code: string
  version: number
}
type Dept = OrgUnit & { companyId: number; parentId: number | null }
type Team = OrgUnit & { departmentId: number }

// A person belongs to exactly one direct unit. Do not traverse a hidden branch.
export async function rollupOrg(
  db: SqlExecutor,
  user: AdminIdentity,
  asOf: string,
  companies: OrgUnit[],
  departments: Dept[],
  teams: Team[],
  positions: OrgUnit[],
  permission: string
) {
  const members = await db.query<{
    department_id: number
    team_id: number | null
    position_id: number | null
    n: number
    heads: string | null
    leaders: string | null
  }>(
    `WITH roster AS (
    SELECT coalesce(t.department_id,(h.s->>'departmentId')::int,e.department_id) AS department_id,
      CASE WHEN h.s ? 'teamId' THEN (h.s->>'teamId')::int ELSE e.team_id END AS team_id,
      CASE WHEN h.s ? 'positionId' THEN (h.s->>'positionId')::int ELSE e.position_id END AS position_id,
      coalesce((h.s->>'isDepartmentHead')::boolean,e.is_department_head) AS head,
      coalesce((h.s->>'isTeamLeader')::boolean,e.is_team_leader) AS leader,
      coalesce(h.s->>'name',e.name) AS name
    FROM employees e
    LEFT JOIN employment_terms t ON t.employee_id=e.id AND t.from_date <= $2 AND (t.until_exclusive IS NULL OR t.until_exclusive>$2)
    LEFT JOIN LATERAL (SELECT before_summary s FROM audit_events
      WHERE entity_type='employee' AND entity_id=e.id AND before_summary ? 'departmentId'
      AND coalesce(effective_date,(occurred_at AT TIME ZONE 'Asia/Taipei')::date)>$2
      ORDER BY coalesce(effective_date,(occurred_at AT TIME ZONE 'Asia/Taipei')::date),id LIMIT 1) h ON true
    WHERE e.hire_date<=$2 AND coalesce(h.s->>'status',e.status::text)<>'departed'
      AND (t.id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM employment_terms x WHERE x.employee_id=e.id AND x.from_date<=$2))
  ) SELECT r.department_id,r.team_id,r.position_id,count(*)::int n,
    string_agg(r.name,'、' ORDER BY r.name) FILTER(WHERE r.head) heads,
    string_agg(r.name,'、' ORDER BY r.name) FILTER(WHERE r.leader) leaders
    FROM roster r JOIN departments d ON d.id=r.department_id
    WHERE EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission=$3
      AND g.company_id=d.company_id AND (g.department_id IS NULL OR g.department_id=d.id))
    GROUP BY r.department_id,r.team_id,r.position_id ORDER BY r.department_id,r.team_id,r.position_id`,
    [user.id, asOf, permission]
  )
  const people = (companyId: number, departmentId: number) =>
    user.grants.some((g) => g.companyId === companyId && g.permission === 'people.view') ||
    user.departmentGrants.some(
      (g) => g.departmentId === departmentId && g.permission === 'people.view'
    )
  const roots = new Map(companies.map((c) => [c.id, { ...c, directCount: 0, totalCount: 0 }]))
  const nodes = new Map(
    departments.map((d) => [d.id, { ...d, directCount: 0, totalCount: 0, heads: '' }])
  )
  const groups = new Map(teams.map((t) => [t.id, { ...t, memberCount: 0, leaders: '' }]))
  const jobs = new Map(positions.map((p) => [p.id, { ...p, employeeCount: 0 }]))
  for (const m of members) {
    const d = nodes.get(m.department_id)
    if (!d) continue
    const job = jobs.get(m.position_id ?? 0)
    if (job) job.employeeCount += m.n
    const company = roots.get(d.companyId)!
    company.totalCount += m.n
    const showNames = people(d.companyId, d.id)
    if (showNames && m.heads) d.heads = [d.heads, m.heads].filter(Boolean).join('、')
    const team = groups.get(m.team_id ?? 0)
    if (team && team.departmentId === d.id) {
      team.memberCount += m.n
      if (showNames && m.leaders)
        team.leaders = [team.leaders, m.leaders].filter(Boolean).join('、')
    } else d.directCount += m.n
    const visited = new Set<number>()
    for (
      let node: typeof d | undefined = d;
      node && !visited.has(node.id);
      node = nodes.get(node.parentId ?? 0)
    ) {
      visited.add(node.id)
      node.totalCount += m.n
    }
  }
  return {
    companies: [...roots.values()],
    departments: [...nodes.values()].map((d) => ({
      ...d,
      parentId: nodes.has(d.parentId ?? 0) ? d.parentId : null,
    })),
    teams: [...groups.values()].map((t) => ({
      ...t,
      leaders: t.leaders || null,
    })),
    positions: [...jobs.values()],
  }
}

// Compare effective grants on the whole moved subtree, including overlapping direct grants.
export async function moveImpact(
  tx: SqlExecutor,
  user: AdminIdentity,
  company: number,
  id: number,
  parent: number | null
) {
  const tree = await tx.query<{
    id: number
    name: string
    parent: number | null
    status: string
  }>(
    'SELECT id,name,parent_department_id AS parent,status FROM departments WHERE company_id=$1 ORDER BY id FOR UPDATE',
    [company]
  )
  const nodes = new Map(tree.map((d) => [d.id, d]))
  if (parent !== null && nodes.get(parent)?.status !== 'active')
    throw new ApiError(422, '請選擇同公司啟用中的上層部門')
  const below = new Set([id])
  for (const row of tree) {
    const seen = new Set<number>()
    let cur = nodes.get(row.id)
    while (cur && !seen.has(cur.id)) {
      if (cur.id === id) {
        below.add(row.id)
        break
      }
      seen.add(cur.id)
      cur = nodes.get(cur.parent ?? 0)
    }
  }
  if (parent !== null && below.has(parent)) throw new ApiError(422, '上層不可選擇本部門或其下層')
  const changes = await tx.query<{
    account_id: number
    department_id: number
    permission: string
    added: boolean
  }>(
    `
    WITH RECURSIVE next_scope(account_id,permission,department_id,inherit_down) AS (
      SELECT a.account_id,p.permission,d.department_id,d.include_descendants
      FROM admin_group_assignments a JOIN admin_assignment_departments d ON d.assignment_id=a.id
      JOIN admin_accounts u ON u.id=a.account_id AND u.enabled
      JOIN permission_groups g ON g.id=a.group_id AND g.enabled
      JOIN group_permissions p ON p.group_id=g.id
      WHERE a.company_id=$1 AND a.enabled AND NOT a.company_wide
      UNION SELECT n.account_id,n.permission,d.id,true FROM next_scope n JOIN departments d
        ON d.company_id=$1 AND (CASE WHEN d.id=$2 THEN $3::integer ELSE d.parent_department_id END)=n.department_id
        WHERE n.inherit_down
    ), old_set AS (SELECT account_id,permission,department_id FROM admin_effective_grants
      WHERE company_id=$1 AND department_id=ANY($4::integer[])),
    new_set AS (SELECT DISTINCT account_id,permission,department_id FROM next_scope WHERE department_id=ANY($4::integer[]))
    SELECT account_id,department_id,permission,o.account_id IS NULL AS added FROM old_set o FULL JOIN new_set n
    USING(account_id,permission,department_id)
    WHERE (o.account_id IS NULL OR n.account_id IS NULL) AND NOT EXISTS(
      SELECT 1 FROM admin_effective_grants g WHERE g.company_id=$1 AND g.department_id IS NULL
       AND g.account_id=coalesce(o.account_id,n.account_id) AND g.permission=coalesce(o.permission,n.permission))
    ORDER BY 1,2,3`,
    [company, id, parent, [...below]]
  )
  const [claims] = await tx.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM expense_claims c
    WHERE c.company_id=$1 AND c.department_id=ANY($2::integer[]) AND EXISTS (
      SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$3 AND g.permission='expense.view'
      AND g.company_id=c.company_id AND (g.department_id IS NULL OR g.department_id=c.department_id))`,
    [company, [...below], user.id]
  )
  const canReadClaims = [...user.grants, ...user.departmentGrants].some(
    (g) => g.permission === 'expense.view' && g.companyId === company
  )
  const visibleClaims = canReadClaims ? claims!.total : null
  const count = (added: boolean) =>
    new Set(changes.filter((c) => c.added === added).map((c) => c.account_id)).size
  return {
    departments: below.size,
    childNames: tree.filter((d) => below.has(d.id) && d.id !== id).map((d) => d.name),
    visibleClaims,
    gained: count(true),
    lost: count(false),
    previewToken: createHash('sha256')
      .update(JSON.stringify([id, parent, tree, changes, visibleClaims]))
      .digest('hex'),
  }
}
