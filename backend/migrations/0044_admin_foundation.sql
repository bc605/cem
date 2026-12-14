-- No implicit grant or ownership changes on upgrade.
ALTER TABLE admin_accounts ADD COLUMN display_name varchar(120),
 ADD COLUMN requires_reassignment boolean NOT NULL DEFAULT false,
 ADD COLUMN standing boolean NOT NULL DEFAULT false,
 ADD CHECK (NOT standing OR (enabled AND employee_id IS NULL));
UPDATE admin_accounts SET display_name=login;
CREATE UNIQUE INDEX admin_employee_unique ON admin_accounts(employee_id) WHERE employee_id IS NOT NULL;
CREATE UNIQUE INDEX admin_standing_company ON admin_accounts(company_id) WHERE standing;
CREATE INDEX assignment_account_active ON admin_group_assignments(account_id,company_id) WHERE enabled;
CREATE INDEX assignment_group_active ON admin_group_assignments(group_id,company_id) WHERE enabled;
CREATE TABLE command_receipts (
 actor_id integer NOT NULL REFERENCES admin_accounts,
 operation text NOT NULL, request_key varchar(128) NOT NULL, fingerprint text NOT NULL,
 result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(actor_id,operation,request_key)
);
CREATE TABLE job_runs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 kind text NOT NULL, business_key text NOT NULL, company_id integer REFERENCES companies,
 requested_by integer REFERENCES admin_accounts, state text NOT NULL DEFAULT 'pending'
 CHECK(state IN ('pending','running','success','failed')),
 attempts integer NOT NULL DEFAULT 0, lease_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz, UNIQUE(kind,business_key)
);
CREATE TABLE outbox_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 event_key text NOT NULL UNIQUE, kind text NOT NULL, record_id text NOT NULL,
 company_id integer NOT NULL REFERENCES companies, created_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz
);
CREATE INDEX outbox_pending ON outbox_events(id) WHERE delivered_at IS NULL;

-- Preserve existing ids. Do not infer past terms from today's department.
CREATE TABLE employee_numbers (
 company_id integer NOT NULL REFERENCES companies,
 employee_no varchar(32) NOT NULL CHECK (btrim(employee_no)<>''),
 employee_id varchar(32) NOT NULL REFERENCES employees,
 PRIMARY KEY(company_id,employee_no),
 UNIQUE(company_id,employee_no,employee_id)
);
INSERT INTO employee_numbers SELECT company_id,id,id FROM employees;
CREATE INDEX employee_number_owner ON employee_numbers(employee_id);
CREATE TABLE employment_terms (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, employee_id varchar(32) NOT NULL,
 company_id integer NOT NULL,employee_no varchar(32) NOT NULL,department_id integer NOT NULL,
 from_date date NOT NULL,until_exclusive date,source_event text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 CHECK(until_exclusive IS NULL OR until_exclusive>from_date),
 UNIQUE(employee_id,from_date),UNIQUE(employee_id,source_event),
 FOREIGN KEY(company_id,employee_no,employee_id) REFERENCES employee_numbers(company_id,employee_no,employee_id),
 FOREIGN KEY(department_id,company_id) REFERENCES departments(id,company_id)
);
CREATE INDEX term_scope ON employment_terms(company_id,department_id,from_date);
CREATE FUNCTION guard_term_dates() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM employees WHERE id=NEW.employee_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM employment_terms t WHERE t.employee_id=NEW.employee_id AND t.id<>NEW.id
  AND daterange(t.from_date,t.until_exclusive,'[)') && daterange(NEW.from_date,NEW.until_exclusive,'[)')) THEN
  RAISE EXCEPTION 'overlapping employment terms' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER employment_interval BEFORE INSERT OR UPDATE ON employment_terms
 FOR EACH ROW EXECUTE FUNCTION guard_term_dates();

-- Capture the affected company at write time. Never expose account secrets in activity.
CREATE TABLE admin_audit_companies (
 event_id integer NOT NULL REFERENCES audit_events,company_id integer NOT NULL REFERENCES companies,
 PRIMARY KEY(event_id,company_id)
);
CREATE INDEX admin_audit_scope ON admin_audit_companies(company_id,event_id);
CREATE FUNCTION log_admin_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.entity_type IN ('admin_account','admin_session') THEN
  INSERT INTO admin_audit_companies SELECT NEW.id,company_id FROM admin_accounts WHERE id::text=NEW.entity_id;
 ELSIF NEW.entity_type='admin_group_assignment' THEN
  INSERT INTO admin_audit_companies SELECT DISTINCT NEW.id,(s->>'companyId')::integer FROM
   (VALUES(NEW.before_summary),(NEW.after_summary)) AS v(s) WHERE s->>'companyId' IS NOT NULL;
 ELSIF NEW.entity_type='permission_group' THEN
  INSERT INTO admin_audit_companies SELECT NEW.id,created_for_company_id FROM permission_groups
   WHERE id::text=NEW.entity_id AND created_for_company_id IS NOT NULL
   UNION SELECT NEW.id,company_id FROM admin_group_assignments WHERE group_id::text=NEW.entity_id AND enabled;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER audit_admin_scope AFTER INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION log_admin_scope();

ALTER TABLE job_runs ADD COLUMN required_permission text, ADD COLUMN department_id integer,
 ADD COLUMN progress integer NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
 ADD COLUMN result_ref text, ADD COLUMN failure_code text,
 ADD FOREIGN KEY (department_id,company_id) REFERENCES departments(id,company_id);

-- React to the effective employment change, never a future-dated draft.
CREATE FUNCTION sync_linked_admin() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 a admin_accounts%ROWTYPE;
 moved boolean := OLD.company_id=NEW.company_id AND OLD.department_id<>NEW.department_id;
 event integer;
BEGIN
 SELECT * INTO a FROM admin_accounts WHERE employee_id=NEW.id FOR UPDATE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF moved OR NEW.status IN ('on_leave','departed') THEN
  UPDATE admin_accounts SET enabled=false,requires_reassignment=(requires_reassignment OR moved),version=version+1 WHERE id=a.id;
  UPDATE outbox_events SET delivered_at=now() WHERE kind='admin.transfer' AND record_id=a.id::text AND delivered_at IS NULL;
  IF moved THEN
   UPDATE admin_group_assignments SET enabled=false,version=version+1 WHERE account_id=a.id AND enabled;
  END IF;
  INSERT INTO audit_events(actor,action,entity_type,entity_id,reason,before_summary,after_summary)
    VALUES('system','employment_disable','admin_account',a.id::text,
      CASE WHEN moved THEN '同公司調動，撤銷指派' ELSE '留停或離職停權' END,
      jsonb_build_object('enabled',a.enabled),jsonb_build_object('enabled',false));
 END IF;
 IF OLD.company_id<>NEW.company_id AND NEW.status='active' AND a.enabled THEN
  UPDATE admin_accounts SET version=version+1 WHERE id=a.id;
  INSERT INTO audit_events(actor,action,entity_type,entity_id,reason)
    VALUES('system','transfer_review','admin_account',a.id::text,'跨公司轉任，待總管理員確認原授權') RETURNING id INTO event;
  INSERT INTO outbox_events(event_key,kind,record_id,company_id)
    VALUES('admin.transfer:'||event,'admin.transfer',a.id::text,a.company_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER employee_admin_status AFTER UPDATE OF status,company_id,department_id ON employees
 FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.company_id<>NEW.company_id OR OLD.department_id<>NEW.department_id)
 EXECUTE FUNCTION sync_linked_admin();
