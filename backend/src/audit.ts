import type { SqlExecutor } from './db.js'
import type { Principal } from './security.js'

export async function audit(
  tx: SqlExecutor, actor: Pick<Principal, 'actor'> & Partial<Principal>, action: string, entityType: string,
  entityId: string, before: Record<string, unknown>, after: Record<string, unknown>, reason = '', effectiveDate: string | null = null
) {
  await tx.query(
    `INSERT INTO audit_events
      (actor, action, entity_type, entity_id, before_summary, after_summary, reason, effective_date)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7,$8)`,
    [actor.actor, action, entityType, entityId, JSON.stringify(before), JSON.stringify(after), reason,effectiveDate]
  )
}
