CREATE TABLE companies (
  id serial PRIMARY KEY,
  code varchar(32) NOT NULL UNIQUE,
  name varchar(120) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive'))
);
CREATE TABLE departments (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  code varchar(32) NOT NULL,
  name varchar(120) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  UNIQUE (company_id, code)
);
CREATE TABLE teams (
  id serial PRIMARY KEY,
  department_id integer NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  code varchar(32) NOT NULL,
  name varchar(120) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  UNIQUE (department_id, code)
);
CREATE TABLE employees (
  id varchar(32) PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  department_id integer NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  team_id integer REFERENCES teams(id) ON DELETE RESTRICT,
  supervisor_id varchar(32) REFERENCES employees(id) ON DELETE RESTRICT,
  name varchar(120) NOT NULL,
  title varchar(120) NOT NULL DEFAULT '',
  phone varchar(40) NOT NULL DEFAULT '',
  email varchar(255) NOT NULL DEFAULT '',
  emergency_contact_name varchar(120) NOT NULL DEFAULT '',
  emergency_contact_phone varchar(40) NOT NULL DEFAULT '',
  hire_date date NOT NULL,
  probation_end_date date,
  employment_stage varchar(16) NOT NULL DEFAULT 'probation' CHECK (employment_stage IN ('probation', 'regular')),
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_leave', 'departed')),
  CHECK ((emergency_contact_name = '') = (emergency_contact_phone = '')),
  CHECK (probation_end_date IS NULL OR probation_end_date >= hire_date)
);
CREATE INDEX employee_org_idx ON employees(company_id, department_id, team_id);
CREATE TABLE audit_events (
  id serial PRIMARY KEY,
  actor varchar(120) NOT NULL,
  action varchar(64) NOT NULL,
  entity_type varchar(32) NOT NULL,
  entity_id varchar(64) NOT NULL,
  before_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  after_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL DEFAULT '',
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_events(entity_type, entity_id, occurred_at DESC);
