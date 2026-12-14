CREATE TABLE office_notice_rules(id serial PRIMARY KEY,company_id int NOT NULL REFERENCES companies,department_id int REFERENCES departments,
 event text NOT NULL CHECK(event IN ('content','calendar')),active boolean NOT NULL DEFAULT true, version int NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX office_rule_scope ON office_notice_rules(company_id,coalesce(department_id,0),event);
CREATE TABLE office_deliveries(event_id int REFERENCES office_events,employee_id text REFERENCES employees,attempts int NOT NULL DEFAULT 0,
 notice_id int REFERENCES employee_publications,last_error text,next_attempt timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(event_id,employee_id));
CREATE VIEW office_activity AS
SELECT company_id,department_id,actor,module,action,record_id,summary,at FROM office_events
UNION ALL SELECT d.company_id,d.id,h.actor,'assets',h.action,h.asset_id::text,h.snapshot->>'name',h.at FROM service_asset_history h JOIN departments d ON d.id=(h.snapshot->>'departmentId')::int
UNION ALL SELECT DISTINCT l.company_id,l.department_id,v.actor,'ledger',v.kind,v.id::text,'傳票 #'||v.id,v.created_at FROM finance_vouchers v JOIN finance_ledger_lines l ON l.voucher_id=v.id
UNION ALL SELECT e.company_id,e.department_id,a.actor,'people',a.action,a.entity_id,'人員主檔變更',a.occurred_at FROM audit_events a JOIN employees e ON e.id=a.entity_id AND a.entity_type='employee' WHERE e.company_id::text=coalesce(a.after_summary->>'companyId',a.before_summary->>'companyId') AND e.department_id::text=coalesce(a.after_summary->>'departmentId',a.before_summary->>'departmentId')
UNION ALL SELECT c.company_id,c.department_id,coalesce(h.actor,'系統'),'expense',h.action,c.id::text,'請款單 #'||c.id,h.occurred_at FROM expense_history h JOIN expense_claims c ON c.id=h.claim_id;
