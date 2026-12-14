CREATE TABLE admin_accounts (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies,
  login text NOT NULL CHECK (length(trim(login)) BETWEEN 1 AND 120),
  password_hash text NOT NULL,
  employee_id varchar(32) REFERENCES employees,
  enabled boolean NOT NULL DEFAULT true,
  failures integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX admin_login_unique ON admin_accounts(lower(trim(login)));

CREATE TABLE admin_sessions (
  token_hash text PRIMARY KEY,
  account_id integer NOT NULL REFERENCES admin_accounts ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX admin_sessions_owner ON admin_sessions(account_id);

CREATE TABLE permission_groups (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE group_permissions (
  group_id integer NOT NULL REFERENCES permission_groups ON DELETE CASCADE,
  permission text NOT NULL,
  PRIMARY KEY (group_id, permission)
);
CREATE TABLE admin_group_assignments (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES admin_accounts ON DELETE CASCADE,
  group_id integer NOT NULL REFERENCES permission_groups,
  company_id integer NOT NULL REFERENCES companies,
  company_wide boolean NOT NULL DEFAULT false,
  UNIQUE (id,company_id)
);
ALTER TABLE departments ADD UNIQUE (id,company_id);
CREATE TABLE admin_assignment_departments (
  assignment_id integer NOT NULL,
  company_id integer NOT NULL,
  department_id integer NOT NULL,
  PRIMARY KEY (assignment_id, department_id),
  FOREIGN KEY (assignment_id,company_id) REFERENCES admin_group_assignments(id,company_id) ON DELETE CASCADE,
  FOREIGN KEY (department_id,company_id) REFERENCES departments(id,company_id)
);

CREATE FUNCTION invalidate_admin_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.enabled IS DISTINCT FROM OLD.enabled OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
    DELETE FROM admin_sessions WHERE account_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER admin_account_access_changed AFTER UPDATE OF enabled,password_hash ON admin_accounts
FOR EACH ROW EXECUTE FUNCTION invalidate_admin_sessions();
