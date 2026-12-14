import { registerAdminWorkspace } from './admin-workspace.js'
import { registerEmployeePortal } from './employee-portal.js'
import { registerSessions } from './employee-session.js'
import { registerWorkbench } from './workbench.js'
import { registerFinance } from './finance.js'
import { registerDashboard } from './dashboard.js'
import { registerPayroll } from './payroll.js'
import Fastify from 'fastify'
import { registerAttendance } from './attendance-settings.js'
import type { Database } from './db.js'
import { registerOrganization } from './organization.js'
import { registerEmployees } from './employees.js'
import { registerEmployeeProfile } from './employee-profile.js'
import { sendError } from './errors.js'
import { principal } from './security.js'

export function buildApp(db: Database) {
  const app = Fastify({ logger: process.env.APP_ENV !== 'test', bodyLimit: 1_000_000 })
  app.get('/health', async () => ({ status: 'ok' }))
  registerSessions(app, db)
  registerAdminWorkspace(app, db)
  registerEmployeePortal(app, db)
  registerFinance(app, db)
  registerWorkbench(app, db)
  registerDashboard(app, db)
  registerPayroll(app, db)
  registerAttendance(app, db)
  registerOrganization(app, db)
  registerEmployees(app, db)
  registerEmployeeProfile(app, db)
  app.get('/api/v1/audit-events', async (request, reply) => {
    try {
      principal(request)
      return await db.query(`SELECT id,actor,action,entity_type,entity_id,
        before_summary,after_summary,reason,occurred_at FROM audit_events ORDER BY id DESC LIMIT 100`)
    } catch (error) { return sendError(reply, error) }
  })
  app.addHook('onClose', async () => db.close())
  return app
}
