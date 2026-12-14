CREATE TABLE employee_credentials (
  employee_id varchar(32) PRIMARY KEY REFERENCES employees(id),
  password_hash text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  failures integer NOT NULL DEFAULT 0,
  locked_until timestamptz
);
CREATE TABLE employee_sessions (
  token_hash text PRIMARY KEY,
  employee_id varchar(32) NOT NULL REFERENCES employee_credentials(employee_id),
  expires_at timestamptz NOT NULL
);
CREATE INDEX employee_session_owner ON employee_sessions(employee_id);
CREATE TABLE employee_access_grants (
  id serial PRIMARY KEY,
  employee_id varchar(32) NOT NULL REFERENCES employee_credentials(employee_id),
  permission text NOT NULL,
  company_id integer NOT NULL REFERENCES companies(id),
  department_id integer REFERENCES departments(id)
);
CREATE UNIQUE INDEX employee_access_grant_scope ON employee_access_grants
  (employee_id, permission, company_id, coalesce(department_id,0));

CREATE FUNCTION invalidate_employee_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status OR lower(trim(OLD.email)) IS DISTINCT FROM lower(trim(NEW.email)) THEN
    DELETE FROM employee_sessions WHERE employee_id=NEW.id;
  END IF;
  IF NEW.status='departed' AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE employee_credentials SET enabled=false WHERE employee_id=NEW.id;
    DELETE FROM employee_access_grants WHERE employee_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER employee_identity_changed AFTER UPDATE OF status,email ON employees
FOR EACH ROW EXECUTE FUNCTION invalidate_employee_session();
