import { registerOfficeOperations } from './office-operations.js'
import { registerContent } from './system-content.js'
import { registerServiceAssets } from './service-assets.js'
import { registerReports } from './finance-reports.js'
import { registerBooks } from './finance-books.js'
import { registerFinanceOverview } from './finance-overview.js'
import { registerInvoices } from './invoices.js'
import { registerSettlement } from './settlement.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from './db.js'
import { ApiError } from './errors.js'
import { principal } from './security.js'
import { registerClaims } from './expense-claims.js'
import { audit } from './audit.js'

import { actor, isAdmin, type ResolveActor, covers, grants, idSchema, paging, scoped } from './finance-scope.js'
const textField = z.string().trim().max(500).default('')
const common = z.object({
  companyId: idSchema,
  name: z.string().trim().min(1).max(120),
  notes: textField,
  active: z.boolean().default(true)
})
const customer = common.extend({
  billingName: textField,
  contact: textField,
  contactInfo: textField,
  customerType: textField
})
const project = common.extend({
  departmentId: idSchema,
  customerId: idSchema.nullable().default(null)
})
export function registerFinance(app: FastifyInstance, db: Database, adminActor?: ResolveActor) {
  const identify = adminActor ?? actor
  app.register(
    async (api) => {
      api.setErrorHandler((e: Error & { code?: string; statusCode?: number }, req, reply) => {
        const status =
          e instanceof z.ZodError
            ? 422
            : e instanceof ApiError
              ? e.statusCode
              : e.code === '23505'
                ? 409
                : (e.statusCode ?? 500)
        const message =
          e instanceof z.ZodError
            ? '請檢查輸入欄位'
            : e instanceof ApiError
              ? e.message
              : status === 409
                ? '名稱或操作已存在'
                : status === 413
                  ? '附件過大'
                  : '請求處理失敗'
        if (status >= 500) req.log.error(e)
        return reply
          .code(status)
          .send({
            code: 'CRM_' + status,
            message,
            error: message,
            requestId: req.id,
            ...(e instanceof z.ZodError ? { fieldErrors: e.issues } : {})
          })
      })
      api.get('/crm-options', scoped, async (req) => {
        const who = identify(req)
        const { claimId,resource } = z.object({ claimId: idSchema.optional(),resource:z.enum(['projects','customers']).optional() }).parse(req.query)
        const [employee] = await db.query<{ company_id: number; department_id: number; name: string }>(
          'SELECT company_id,department_id,name FROM employees WHERE id=$1',
          [isAdmin(who) ? null : who]
        )
        const me = employee ?? { company_id: 0, department_id: 0, name: '管理後台' }
        if (claimId) {
          if (isAdmin(who)) throw new ApiError(403, '請從員工前台編輯報銷')
          const [owner] = await db.query<{ company_id: number; department_id: number }>(
            'SELECT company_id,department_id FROM expense_claims WHERE employee_id=$1 AND id=$2',
            [who, claimId]
          )
          if (!owner) throw new ApiError(404, '找不到請款單')
          Object.assign(me!, owner)
        }
        const reviewRights = await grants(db, who, 'expense.view')
        const maintenanceRights = [...await grants(db, who, 'master.manage'),...(resource?await grants(db,who,resource+'.manage'):[])]
        const allocationRights = await grants(db, who, 'expense.allocate')
        const legacyRights = await grants(db,who,'master.view')
        const customerRights=[...legacyRights,...await grants(db,who,'customers.view')]
        const masterRights = [...legacyRights,...(resource?await grants(db,who,resource+'.view'):[])]
        const permitted = masterRights
          .filter((g) => g.department_id === null)
          .map((g) => g.company_id)
        const companies = await db.query(
          'SELECT id,name FROM companies WHERE id=ANY($1::int[]) ORDER BY name',
          [[...masterRights.map(g => g.company_id), ...reviewRights.map((g) => g.company_id), me!.company_id]]
        )
        const departments = await db.query(
          "SELECT id,name,company_id FROM departments WHERE status='active' AND company_id=ANY($1::int[]) ORDER BY name",
          [[...masterRights.map(g => g.company_id), ...reviewRights.map((g) => g.company_id), me!.company_id]]
        )
        const projects = await db.query(
          "SELECT p.id,p.name,p.department_id,c.billing_name FROM crm_projects p LEFT JOIN crm_customers c ON c.id=p.customer_id AND c.active WHERE p.active AND p.company_id=$1 ORDER BY p.name",
          [me!.company_id]
        )
        const allocationDepartments = departments.filter(
          (d) =>
            d.company_id === me!.company_id &&
            (d.id === me!.department_id || covers(allocationRights, me!.company_id, Number(d.id)))
        )
        const availableDepartments = departments.filter(
          (d) =>
            covers(masterRights, Number(d.company_id), Number(d.id)) ||
            allocationDepartments.some((a) => a.id === d.id)
        )
        const reviewDepartments = departments.filter((d) =>
          covers(reviewRights, Number(d.company_id), Number(d.id))
        )
        const reviewCompanies = companies.filter((c) =>
          reviewRights.some((g) => g.company_id === c.id)
        )
        const availableProjects = projects.filter((p) =>
          allocationDepartments.some((d) => d.id === p.department_id)
        )
        return {
          me,
          companies,
          reviewDepartments,
          reviewCompanies,
          customerChoices: await db.query('SELECT id,name,company_id FROM crm_customers WHERE active AND company_id=ANY($1::int[]) ORDER BY name', [[...new Set(customerRights.filter(g=>g.department_id===null).map(g => g.company_id))]]),
          manageableDepartments: availableDepartments.filter(d => covers(masterRights,Number(d.company_id),Number(d.id)) && covers(maintenanceRights,Number(d.company_id),Number(d.id))),
          departments: availableDepartments,
          projects: availableProjects,
          allocationDepartments,
          manageableCompanies: companies.filter(c => permitted.includes(Number(c.id)) && covers(maintenanceRights, Number(c.id), null)),
          masterCompanies: companies.filter((c) => permitted.includes(Number(c.id)))
        }
      })
      for (const kind of ['projects', 'customers'] as const) {
        const table = 'crm_' + kind
        const scopeSql = `EXISTS (SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS g(company_id int,department_id int)
          WHERE g.company_id=${table}.company_id AND (g.department_id IS NULL${kind === 'projects' ? ' OR g.department_id=crm_projects.department_id' : ''}))`
        api.get('/' + kind + '/:id', scoped, async (req) => {
          const rights = [...await grants(db, identify(req), 'master.view'),...await grants(db,identify(req),kind+'.view')]
          const [row] = await db.query(
            'SELECT * FROM ' + table + ' WHERE id=$1 AND ' + scopeSql,
            [idSchema.parse((req.params as { id: string }).id), JSON.stringify(rights)]
          )
          if (!row) throw new ApiError(404, '找不到主檔')
          return row
        })
        api.get('/' + kind, scoped, async (req) => {
          const q = paging
            .extend({
              search: z.string().max(120).default(''),
              companyId: idSchema.optional(),
              customerId: idSchema.optional()
            })
            .parse(req.query)
          const rights = [...await grants(db, identify(req), 'master.view'),...await grants(db,identify(req),kind+'.view')]
          if (!rights.length) throw new ApiError(403, '缺少公司主檔查閱權')
          const where =
            ' FROM ' +
            table +
            " WHERE " + scopeSql + " AND ($1::int IS NULL OR company_id=$1) AND (name ILIKE '%'||$3||'%' OR id::text=$3)" +
            (kind === 'projects' ? ' AND ($4::int IS NULL OR customer_id=$4)' : '')
          const params: unknown[] = [q.companyId ?? null, JSON.stringify(rights), q.search]
          if (kind === 'projects') params.push(q.customerId ?? null)
          const [count] = await db.query<{ n: number }>('SELECT count(*)::int AS n' + where, params)
          const columns =
            kind === 'projects'
              ? '*, (SELECT name FROM crm_customers WHERE id=crm_projects.customer_id) AS customer_name'
              : '*'
          const items = await db.query(
            'SELECT ' +
              columns +
              where +
              ' ORDER BY id DESC LIMIT $' +
              (params.length + 1) +
              ' OFFSET $' +
              (params.length + 2),
            [...params, q.pageSize, (q.page - 1) * q.pageSize]
          )
          return { items, total: count!.n, page: q.page, pageSize: q.pageSize }
        })
        for (const edit of [false, true]) {
          api.route({
            method: edit ? 'PATCH' : 'POST',
            url: '/' + kind + (edit ? '/:id' : ''),
            ...scoped,
            handler: async (req, reply) => {
              const who = identify(req)
              const data = (kind === 'projects' ? project : customer).parse(req.body)
              const id = edit ? idSchema.parse((req.params as { id: string }).id) : null
              const version = edit ? z.object({ version: idSchema }).parse(req.body).version : null
              return db.transaction(async (tx) => {
                const legacy=await grants(tx,who,'master.view'),view = [...legacy,...await grants(tx,who,kind+'.view')],
                  manage = [...await grants(tx, who, 'master.manage'),...await grants(tx,who,kind+'.manage')]
                const department = 'departmentId' in data ? data.departmentId : null
                if (!covers(view, data.companyId, department) || !covers(manage, data.companyId, department))
                  throw new ApiError(403, '缺少公司主檔維護權')
                const [old] = id
                  ? await tx.query(
                      'SELECT * FROM ' + table + ' WHERE id=$1 AND company_id=$2 FOR UPDATE',
                      [id, data.companyId]
                    )
                  : []
                if (edit && !old) throw new ApiError(404, '找不到主檔')
                if (old && kind === 'projects' && (!covers(view,data.companyId,Number(old.department_id)) || !covers(manage,data.companyId,Number(old.department_id)))) throw new ApiError(404, '找不到主檔')
                if (old && old.version !== version) throw new ApiError(409, '主檔已更新')
                const fields: Record<string, unknown> = {
                  company_id: data.companyId,
                  name: data.name,
                  notes: data.notes,
                  active: data.active
                }
                if ('departmentId' in data) {
                  if (
                    !(
                      await tx.query('SELECT id FROM departments WHERE id=$1 AND company_id=$2', [
                        data.departmentId,
                        data.companyId
                      ])
                    ).length
                  )
                    throw new ApiError(422, '部門不屬於此公司')
                  if (data.customerId && old?.customer_id!==data.customerId && !covers([...legacy,...await grants(tx,who,'customers.view')],data.companyId,null))
                    throw new ApiError(403,'缺少客戶選用權')
                  if (
                    data.customerId &&
                    !(
                      await tx.query(
                        'SELECT id FROM crm_customers WHERE id=$1 AND company_id=$2 AND (active OR id=$3) FOR SHARE',
                        [data.customerId, data.companyId, old?.customer_id ?? null]
                      )
                    ).length
                  )
                    throw new ApiError(422, '客戶無效')
                  Object.assign(fields, {
                    department_id: data.departmentId,
                    customer_id: data.customerId
                  })
                } else
                  Object.assign(fields, {
                    billing_name: data.billingName,
                    contact: data.contact,
                    contact_info: data.contactInfo,
                    customer_type: data.customerType
                  })
                const keys = Object.keys(fields),
                  values = Object.values(fields)
                const sql = edit
                  ? 'UPDATE ' +
                    table +
                    ' SET ' +
                    keys.map((k, i) => k + '=$' + (i + 1)).join(',') +
                    ',version=version+1 WHERE id=$' +
                    (keys.length + 1)
                  : 'INSERT INTO ' +
                    table +
                    ' (' +
                    keys.join(',') +
                    ') VALUES (' +
                    keys.map((_, i) => '$' + (i + 1)).join(',') +
                    ')'
                const [row] = await tx.query(sql + ' RETURNING *', edit ? [...values, id] : values)
                await audit(
                  tx,
                  isAdmin(who) ? {actor:'admin:'+who.id} : principal(req),
                  edit ? 'update' : 'create',
                  table,
                  String(row!.id),
                  old ?? {},
                  row!
                )
                reply.code(edit ? 200 : 201)
                return row
              })
            }
          })
        }
      }
      registerOfficeOperations(api,db,identify)
      registerContent(api,db,identify)
      registerServiceAssets(api,db,identify)
      registerReports(api,db,identify)
      registerBooks(api,db,identify)
      registerFinanceOverview(api, db, identify)
      registerClaims(api, db, identify)
      registerSettlement(api, db, identify)
      registerInvoices(api, db, identify)
    },
    { prefix: adminActor ? '' : '/api/v1' }
  )
}
