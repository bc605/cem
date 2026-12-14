ALTER TABLE employees
  ADD COLUMN employee_no varchar(32),
  ADD COLUMN profile_note text NOT NULL DEFAULT '',
  ADD COLUMN version integer NOT NULL DEFAULT 1;
UPDATE employees SET employee_no=id;
ALTER TABLE employees ALTER COLUMN employee_no SET NOT NULL;
CREATE UNIQUE INDEX employee_no_per_company ON employees(company_id, employee_no);
CREATE FUNCTION assign_default_employee_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.employee_no:=coalesce(NEW.employee_no,NEW.id);
 RETURN NEW;
END $$;
CREATE TRIGGER employee_no_default BEFORE INSERT ON employees FOR EACH ROW EXECUTE FUNCTION assign_default_employee_number();
CREATE TRIGGER employee_version BEFORE UPDATE ON employees FOR EACH ROW EXECUTE FUNCTION bump_org_version();

ALTER TABLE employee_attendance_access ADD COLUMN remote boolean NOT NULL DEFAULT false,
 ADD COLUMN remote_until date, ADD CHECK(remote_until IS NULL OR (remote AND remote_until>=starts));
CREATE INDEX employee_event_history ON audit_events(entity_id,effective_date,id) WHERE entity_type='employee';
CREATE INDEX pending_job_dates ON pending_employment_changes(employee_id,effective_date);
ALTER TABLE pending_employment_changes ADD COLUMN next_number varchar(32);
CREATE FUNCTION invalidate_employee_credentials() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM employee_sessions WHERE employee_id=NEW.employee_id;
 RETURN NEW;
END $$;
CREATE TRIGGER employee_credentials_changed AFTER UPDATE OF enabled,password_hash ON employee_credentials
 FOR EACH ROW EXECUTE FUNCTION invalidate_employee_credentials();

ALTER TABLE employee_attachments ADD COLUMN uploaded_at timestamptz, ADD COLUMN uploaded_by text;
ALTER TABLE employee_attachments ALTER COLUMN uploaded_at SET DEFAULT now();

ALTER TABLE employee_attachments ADD COLUMN purpose text NOT NULL DEFAULT '其他';

-- The organizational owner of a completed record follows its business date.
-- Passing NULL resolves today's assignee for outstanding work.
CREATE FUNCTION employee_scope_at(staff varchar, business_day date)
RETURNS TABLE (id varchar,name text,nickname text,employee_no text,company_id integer,department_id integer,team_id integer)
LANGUAGE sql STABLE AS $$
 SELECT e.id,e.name::text,e.nickname::text,
   coalesce(t.employee_no,h.s->>'employeeNo',e.employee_no)::text,
   coalesce(t.company_id,(h.s->>'companyId')::int,e.company_id),
   coalesce(t.department_id,(h.s->>'departmentId')::int,e.department_id),
   CASE WHEN h.s ? 'teamId' THEN (h.s->>'teamId')::int ELSE e.team_id END
 FROM employees e
 LEFT JOIN employment_terms t ON t.employee_id=e.id AND t.from_date<=business_day
   AND (t.until_exclusive IS NULL OR t.until_exclusive>business_day)
 LEFT JOIN LATERAL (
    SELECT before_summary AS s FROM audit_events a WHERE a.entity_type='employee' AND a.entity_id=e.id
    AND a.before_summary ? 'departmentId' AND a.effective_date>business_day
    ORDER BY a.effective_date,a.id LIMIT 1
 ) h ON true WHERE e.id=staff
$$;
