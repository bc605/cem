import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from './db.js'
import { ApiError, sendError } from './errors.js'
import { principal } from './security.js'
import { paging } from './finance-scope.js'

// This view belongs to the local full-access workbench. Employee credentials
// and department grants do not authorize global system administration.
const publications = `SELECT p.id,p.title,c.name AS company,p.published_at AS date,
  (SELECT count(*)::int FROM employee_publication_reads r WHERE r.publication_id=p.id AND r.acknowledged_at IS NOT NULL) AS acknowledged
  FROM employee_publications p JOIN companies c ON c.id=p.company_id`
const lists = {
  users: `SELECT a.id,a.login,c.name AS company,CASE WHEN NOT a.enabled THEN '已停用'
    WHEN a.locked_until>now() THEN '暫時鎖定' ELSE '已啟用' END AS status
    FROM admin_accounts a JOIN companies c ON c.id=a.company_id`,
  announcements: publications + " WHERE p.kind='announcement'",
  handbooks: publications + " WHERE p.kind='handbook'",
  feedback: `SELECT f.id,e.name,c.name AS company,f.body,f.created_at AS date
    FROM employee_feedback f JOIN employees e ON e.id=f.employee_id JOIN companies c ON c.id=e.company_id`,
  audit: 'SELECT id,actor,action,entity_type,entity_id,occurred_at AS date FROM audit_events'
}
export function registerWorkbench(app: FastifyInstance, db: Database) {
  app.get('/api/v1/workbench/:resource',async(req,reply)=>{
    try {
      if(principal(req).role !== 'dev-admin') throw new ApiError(403,'需要總後台權限')
      const key=z.enum(['users','announcements','handbooks','feedback','audit']).parse((req.params as {resource:string}).resource)
      const {page,pageSize}=paging.parse(req.query)
      const sql=lists[key]
      const [count]=await db.query<{total:number}>('SELECT count(*)::int AS total FROM ('+sql+') rows',[])
      const items=await db.query('SELECT * FROM ('+sql+') rows ORDER BY '+(key==='users'?'id':'date DESC,id DESC')+' LIMIT $1 OFFSET $2',[pageSize,(page-1)*pageSize])
      return {items,total:count!.total,page,pageSize}
    } catch(e){return sendError(reply,e)}
  })
}
