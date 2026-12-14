import { adminWrite } from './admin-contract.js'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { type AdminIdentity } from './admin-scope.js'
import type { Database, SqlExecutor } from './db.js'
import { ApiError } from './errors.js'
import { idSchema, paging } from './finance-scope.js'

const catalog = [
  {
    feature: '組織管理',
    actions: [
      { key: 'organization.view', label: '查看' },
      { key: 'organization.manage', label: '維護組織' },
      { key: 'organization.positions', label: '維護共用職務' },
      { key: 'organization.createCompany', label: '建立公司與初始指派' }
    ]
  },
  {
    feature: '人員管理',
    actions: [
      { key: 'people.view', label: '查看' },
      { key: 'people.create', label: '員工建檔與開通' },
      { key: 'people.edit', label: '編輯員工主檔' },
      { key: 'people.credentials', label: '維護員工憑證' }
    ]
  },
  {
    feature: '出勤與排班',
    actions: [
      { key: 'attendance.view', label: '查看' },
      { key: 'attendance.review', label: '審核' },
      { key: 'attendance.create', label: '新增設定與排班草稿' },
      { key: 'attendance.edit', label: '編輯設定與人員出勤指派' },
      { key: 'attendance.publish', label: '發布與停用出勤設定' },
      { key: 'schedule.publish', label: '發布班表' }
    ]
  },
  {
    feature: '基礎資料',
    actions: [
      { key: 'master.view', label: '查看主檔' },
      { key: 'master.manage', label: '建檔與維護' }
    ]
  },
  {
    feature: '請款管理',
    actions: [
      { key: 'expense.view', label: '查看' },
      { key: 'expense.return', label: '退回補件' },
      { key: 'expense.approve', label: '核准' }
    ]
  },
  {
    feature: '對客請款單',
    actions: [
      { key: 'invoice.view', label: '查看' },
      { key: 'invoice.edit', label: '維護草稿' },
      { key: 'invoice.post', label: '建立應收' },
      { key: 'invoice.receive', label: '登記收款' }
    ]
  },
  {
    feature: '帳務與資金',
    actions: [
      { key: 'finance.post', label: '請款過帳' },
      { key: 'finance.pay', label: '登記付款' },
      { key: 'bank.view', label: '查閱帳戶' },
      { key: 'bank.manage', label: '建立帳戶' },
      { key: 'bank.transfer', label: '帳戶互轉' },
      { key: 'books.view', label: '查閱公司帳簿' },
      { key: 'books.manage', label: '科目與傳票維護' },
      { key: 'books.close', label: '關閉期間' },
      { key: 'reports.view', label: '查閱部門財務報表' },
      { key: 'bank.reconcile', label: '匯入及對帳' }
    ]
  },
  ...[
    ['content', '公告與員工守則'],
    ['calendar', '行事曆活動'],
    ['feedback', '意見箱'],
    ['notices', '通知設定']
  ].map(([prefix, feature]) => ({
    feature: feature!,
    actions: [
      { key: prefix + '.view', label: '查閱' },
      { key: prefix + '.manage', label: '維護' }
    ]
  })),
  {
    feature: '操作紀錄',
    actions: [
      { key: 'activity.view', label: '查閱' },
      { key: 'activity.export', label: '匯出' }
    ]
  },
  {
    feature: '網域與帳號',
    actions: [
      { key: 'assets.view', label: '查看資產與提醒' },
      { key: 'assets.manage', label: '建檔、移交及續約' }
    ]
  },
  { feature: '附件', actions: [{ key: 'attachments.read', label: '讀取' }] },
  {
    feature: '薪資',
    actions: [
      { key: 'payroll.view', label: '查看' },
      { key: 'payroll.calculate', label: '試算' },
      { key: 'payroll.confirm', label: '確認' },
      { key: 'payroll.export', label: '匯出' },
      { key: 'payroll.receipt', label: '登記給付' },
      { key: 'payroll.publish', label: '發布' }
    ]
  },
  {
    feature: '使用者帳號',
    actions: [
      { key: 'system.users.view', label: '查看' },
      { key: 'system.users.create', label: '新增' },
      { key: 'system.users.edit', label: '編輯帳號' },
      { key: 'system.users.status', label: '停用與重新啟用' },
      { key: 'system.users.reset', label: '重設密碼' },
      { key: 'system.users.assign', label: '指派權限' }
    ]
  },
  {
    feature: '權限群組',
    actions: [
      { key: 'system.groups.view', label: '查看' },
      { key: 'system.groups.create', label: '新增' },
      { key: 'system.groups.edit', label: '編輯' }
    ]
  }
]
// Keep legacy keys readable on existing groups only. Never expand their permissions on upgrade.
const retired = new Set([
  'master.view',
  'master.manage',
  'attendance.review',
  'payroll.export',
  'books.close',
  'bank.reconcile',
  'finance.post',
  'people.credentials'
])
const features: Record<string, Record<string, string>> = {
  人員及憑證: {
    'people.transfer': '任職異動',
    'people.sensitive': '敏感資料',
    'people.activate': '員工開通',
    'people.status': '員工啟停',
    'people.reset': '重設密碼',
    'attachments.upload': '上傳附件'
  },
  打卡與定位: {
    'attendance.manual': '補登',
    'attendance.sync': '同步',
    'attendance.export': '匯出',
    'correction.review': '補卡審核',
    'correction.exception': '超限核准',
    'location.review': '定位核對',
    'location.view': '精確位置',
    'location.export': '匯出定位'
  },
  請假與日誌: {
    'leave.create': '代建假單',
    'leave.review': '假單審核',
    'leave.revoke': '撤假',
    'leave.expiry': '到期核定',
    'worklog.create': '代填',
    'worklog.return': '退回',
    'schedule.review': '排休審核',
    'attendance.assign': '個人指派'
  },
  薪資明細與給付: {
    'payroll.full': '公司完整薪資',
    'compensation.view': '薪資投保查閱',
    'compensation.edit': '薪資投保維護',
    'payroll.adjust': '當期調整',
    'payroll.reopen': '未付重開',
    'payroll.correction': '跨期差額',
    'payroll.sheetExport': '匯出試算表',
    'payroll.bankExport': '銀行檔匯出',
    'payroll.download': '下載原檔',
    'payroll.publication': '設定公開日'
  },
  戶頭及幣別: {
    'bank.use': '使用戶頭',
    'bank.balance': '完整餘額',
    'bank.movements': '完整流水',
    'currency.view': '幣別查看',
    'currency.manage': '幣別維護',
    'rate.view': '匯率查看',
    'rate.manage': '匯率維護',
    'rate.history': '匯率歷程'
  },
  請款及收支: {
    'expense.create': '非員工建單',
    'expense.rate': '填應付匯率',
    'expense.allocate': '跨部門分攤',
    'expense.revoke': '撤銷核准',
    'cash.view': '查看收支',
    'cash.direct': '直接記收支',
    'cash.confirm': '確認實收實付',
    'cash.reconcile': '核對戶頭餘額',
    'cash.export': '匯出收支',
    'cash.petty': '零用金直付',
    'cash.refund': '退款',
    'cash.classify': '分類分攤更正',
    'cash.reverse': '沖正'
  },
  科目與報表設定: {
    'subjects.view': '科目查閱',
    'subjects.manage': '科目維護',
    'reports.mapping': '報表對照',
    'reports.opening': '期初',
    'reports.closingRate': '期末換算',
    'reports.adjust': '調整',
    'reports.full': '完整帳本'
  },
  業務管理: {
    'projects.view': '專案查看',
    'projects.manage': '專案維護',
    'customers.view': '客戶查看',
    'customers.manage': '客戶維護'
  },
  內容發布: {
    'announcements.edit': '公告編輯',
    'announcements.publish': '公告發布',
    'announcements.replies': '簽收查閱',
    'handbooks.edit': '守則編輯',
    'handbooks.publish': '守則發布'
  }
}
for (const [kind, name] of Object.entries({
  cashbook: '收支表',
  balanceSheet: '資產負債表',
  profitLoss: '損益表',
  cashFlow: '現金流量表'
}))
  features[name] = {
    ['reports.' + kind + '.view']: '查看',
    ['reports.' + kind + '.export']: '匯出'
  }
const currentCatalog = [
  ...catalog
    .map((f) => ({
      ...f,
      actions: f.actions.filter(
        (a) => !retired.has(a.key) && !a.key.startsWith('assets.') && !a.key.startsWith('invoice.')
      )
    }))
    .filter((f) => f.actions.length),
  ...Object.entries(features).map(([feature, items]) => ({
    feature,
    actions: Object.entries(items).map(([key, label]) => ({ key, label }))
  }))
]
const known = new Set(currentCatalog.flatMap((f) => f.actions.map((a) => a.key)))
export const adminSetupPermissions = [...known]
const input = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000),
  enabled: z.boolean(),
  permissions: z.array(z.string().min(1).max(120)).max(200),
  reason: z.string().trim().min(1).max(500)
})
const has = (user: AdminIdentity, companyId: number, action: string) =>
  user.grants.some((g) => g.companyId === companyId && g.permission === action)
function readable(user: AdminIdentity) {
  const ids = user.grants
    .filter((g) => g.permission === 'system.groups.view')
    .map((g) => g.companyId)
  if (!ids.length) throw new ApiError(403, '缺少權限群組查看權')
  return ids
}
const visible = `(g.created_for_company_id=ANY($1::int[]) OR EXISTS (
  SELECT 1 FROM admin_group_assignments a WHERE a.enabled AND a.group_id=g.id AND a.company_id=ANY($1::int[])))`
type Group = {
  id: number
  code: string
  name: string
  description: string
  enabled: boolean
  version: number
  permissions: string[]
  companies: number[]
  assignments: number
}
const select = `SELECT g.id,g.code,g.name,g.description,g.enabled,g.version,
  ARRAY(SELECT permission FROM group_permissions p WHERE p.group_id=g.id ORDER BY permission) AS permissions,
  ARRAY(SELECT a.company_id FROM admin_group_assignments a WHERE a.enabled AND a.group_id=g.id
    UNION SELECT g.created_for_company_id WHERE g.created_for_company_id IS NOT NULL) AS companies,
  (SELECT count(*)::int FROM admin_group_assignments a WHERE a.enabled AND a.group_id=g.id AND a.company_id=ANY($1::int[])) AS assignments
  FROM permission_groups g`
function editable(user: AdminIdentity, g: Group) {
  return (
    g.companies.length > 0 &&
    g.companies.every(
      (id) =>
        has(user, id, 'system.groups.edit') &&
        has(user, id, 'system.groups.view') &&
        g.permissions.every((p) => has(user, id, p))
    )
  )
}
function present(user: AdminIdentity, g: Group) {
  const { companies, ...fields } = g
  return {
    ...fields,
    editable: editable(user, g),
    allowedActions: editable(user, g)
      ? ['view', 'preview', 'edit', g.enabled ? 'disable' : 'enable']
      : ['view'],
    allowed: [...known].filter((p) => companies.every((id) => has(user, id, p)))
  }
}
async function permissions(tx: SqlExecutor, id: number, keys: string[]) {
  await tx.query('DELETE FROM group_permissions WHERE group_id=$1', [id])
  await tx.query(
    'INSERT INTO group_permissions(group_id,permission) SELECT $1,unnest($2::text[])',
    [id, [...new Set(keys)]]
  )
}
export function registerAdminGroups(
  api: FastifyInstance,
  db: Database,
  identity: (r: FastifyRequest) => AdminIdentity
) {
  const groupId = (req: FastifyRequest) => idSchema.parse((req.params as { id: string }).id)
  async function find(tx: SqlExecutor, user: AdminIdentity, id: number, lock = false) {
    if (lock)
      await tx.query(
        'SELECT g.id FROM permission_groups g WHERE ' + visible + ' AND g.id=$2 FOR UPDATE',
        [readable(user), id]
      )
    const [row] = await tx.query<Group>(select + ' WHERE ' + visible + ' AND g.id=$2', [
      readable(user),
      id
    ])
    if (!row) throw new ApiError(404, '找不到權限群組')
    return row
  }
  api.get('/permissions/catalog', async (req) => {
    readable(identity(req))
    return currentCatalog
  })
  api.get('/permission-groups', async (req) => {
    const user = identity(req),
      ids = readable(user)
    const { page, pageSize, search, keyword, companyId, status } = paging
      .extend({
        search: z.string().trim().max(120).default(''),
        keyword: z.string().max(120).optional(),
        companyId: idSchema.optional(),
        status: z.enum(['enabled', 'disabled']).optional()
      })
      .parse(req.query)
    const scope = companyId ? ids.filter((id) => id === companyId) : ids
    const where =
      ' WHERE ' +
      visible +
      " AND (g.name ILIKE '%'||$2||'%' OR g.code ILIKE '%'||$2||'%') AND ($3::boolean IS NULL OR g.enabled=$3)"
    const [count] = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM permission_groups g' + where,
      [scope, keyword ?? search, status ? status === 'enabled' : null]
    )
    const items = await db.query<Group>(select + where + ' ORDER BY g.id LIMIT $4 OFFSET $5', [
      scope,
      keyword ?? search,
      status ? status === 'enabled' : null,
      pageSize,
      (page - 1) * pageSize
    ])
    return { items: items.map((g) => present(user, g)), page, pageSize, total: count!.n }
  })
  api.get('/permission-groups/:id', async (req) =>
    present(identity(req), await find(db, identity(req), groupId(req)))
  )
  api.post('/permission-groups/:id/preview', async (req) => {
    const actor = identity(req),
      g = await find(db, actor, groupId(req))
    const next = z
      .strictObject({
        permissions: z.array(z.string()).optional(),
        enabled: z.boolean().optional(),
        version: idSchema.optional()
      })
      .parse(req.body)
    if (next.version && next.version !== g.version)
      throw new ApiError(409, '群組已更新，請重新載入')
    const selected = next.permissions ?? g.permissions
    if (
      !editable(actor, g) ||
      selected.some((p) => !present(actor, g).allowed.includes(p) && !g.permissions.includes(p))
    )
      throw new ApiError(403, '超出可委派權限')
    const accounts = await db.query(
      `SELECT DISTINCT a.id,a.login FROM admin_group_assignments x JOIN admin_accounts a ON a.id=x.account_id
      WHERE x.group_id=$1 AND x.enabled AND a.company_id=ANY($2::int[])`,
      [
        g.id,
        actor.grants.filter((a) => a.permission === 'system.users.view').map((a) => a.companyId)
      ]
    )
    return {
      accounts,
      assignments: g.assignments,
      before: g.enabled ? g.permissions : [],
      after: (next.enabled ?? g.enabled) ? selected : []
    }
  })
  api.post('/permission-groups/:id/copy', async (req, reply) => {
    const fields = z
      .strictObject({
        name: input.shape.name,
        companyId: idSchema,
        reason: input.shape.reason,
        version: idSchema
      })
      .parse(req.body)
    const result = await adminWrite(db, req, async (tx, user) => {
      const source = await find(tx, user, groupId(req), true)
      if (source.version !== fields.version) throw new ApiError(409, '請重新讀取群組')
      if (
        !has(user, fields.companyId, 'system.groups.create') ||
        !has(user, fields.companyId, 'system.groups.view') ||
        source.permissions.some((p) => !known.has(p) || !has(user, fields.companyId, p))
      )
        throw new ApiError(403, '群組含舊版或不可委派權限，請另行建組')
      const [row] = await tx.query<{ id: number }>(
        'INSERT INTO permission_groups(code,name,description,created_for_company_id) VALUES($1,$2,$3,$4) RETURNING id',
        ['GRP-' + randomUUID(), fields.name, source.description, fields.companyId]
      )
      await permissions(tx, row!.id, source.permissions)
      await tx.query(
        "INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,after_summary) VALUES($1,'copy','permission_group',$2,$3,$4)",
        [
          'admin:' + user.id,
          String(row!.id),
          fields.reason,
          JSON.stringify({ sourceId: source.id })
        ]
      )
      return row!
    })
    return reply.code(201).send(result)
  })
  for (const action of ['enable', 'disable'])
    api.post('/permission-groups/:id/' + action, async (req) => {
      const data = z.strictObject({ version: idSchema, reason: input.shape.reason }).parse(req.body)
      const id = groupId(req)
      return adminWrite(db, req, async (tx, user) => {
        const before = await find(tx, user, id, true)
        if (!editable(user, before)) throw new ApiError(403, '無權修改此群組')
        const enabled = action === 'enable'
        if (before.version !== data.version || before.enabled === enabled)
          throw new ApiError(409, '狀態已變更，請重新載入')
        await tx.query('UPDATE permission_groups SET enabled=$2,version=version+1 WHERE id=$1', [
          id,
          enabled
        ])
        await tx.query(
          "INSERT INTO audit_events(actor,action,entity_type,entity_id,reason) VALUES($1,$2,'permission_group',$3,$4)",
          ['admin:' + user.id, action, String(id), data.reason]
        )
        return { id }
      })
    })
  api.post('/permission-groups', async (req, reply) => {
    const data = input.extend({ companyId: idSchema }).strict().parse(req.body)
    const result = await adminWrite(db, req, async (tx, user) => {
      if (
        !readable(user).includes(data.companyId) ||
        !has(user, data.companyId, 'system.groups.create') ||
        data.permissions.some((p) => !known.has(p) || !has(user, data.companyId, p))
      )
        throw new ApiError(403, '超出可建立或委派的範圍')
      const [group] = await tx.query<{ id: number }>(
        `INSERT INTO permission_groups(code,name,description,enabled,created_for_company_id)
        VALUES($1,$2,$3,$4,$5) RETURNING id`,
        ['GRP-' + randomUUID(), data.name, data.description, data.enabled, data.companyId]
      )
      const id = group!.id
      await permissions(tx, id, data.permissions)
      const after = await find(tx, user, id)
      await tx.query(
        `INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,after_summary)
        VALUES($1,'create','permission_group',$2,$3,$4::jsonb)`,
        ['admin:' + user.id, String(id), data.reason, JSON.stringify(after)]
      )
      return { id }
    })
    reply.code(201)
    return result
  })
  api.patch('/permission-groups/:id', async (req) => {
    const id = groupId(req),
      patch = input
        .partial()
        .extend({ version: idSchema, reason: input.shape.reason })
        .strict()
        .parse(req.body)
    return adminWrite(db, req, async (tx, user) => {
      const before = await find(tx, user, id, true)
      const data = { ...before, ...patch }
      if (
        !editable(user, before) ||
        data.permissions.some(
          (p) =>
            (!known.has(p) && !before.permissions.includes(p)) ||
            !before.companies.every((c) => has(user, c, p))
        )
      )
        throw new ApiError(403, '超出可編輯或委派的範圍')
      if (before.version !== data.version) throw new ApiError(409, '群組已更新，請重新載入')
      await tx.query(
        'UPDATE permission_groups SET name=$2,description=$3,enabled=$4,version=version+1 WHERE id=$1',
        [id, data.name, data.description, data.enabled]
      )
      await permissions(tx, id, data.permissions)
      const after = await find(tx, user, id)
      await tx.query(
        `INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,before_summary,after_summary)
        VALUES($1,'update','permission_group',$2,$3,$4::jsonb,$5::jsonb)`,
        ['admin:' + user.id, String(id), data.reason, JSON.stringify(before), JSON.stringify(after)]
      )
      return { id }
    })
  })
}
