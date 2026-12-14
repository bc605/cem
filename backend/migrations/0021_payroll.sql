CREATE TABLE salary_versions (
  employee_id text REFERENCES employees(id), starts date NOT NULL, details jsonb NOT NULL,
  PRIMARY KEY(employee_id, starts)
);
INSERT INTO salary_versions SELECT employee_id,(now() AT TIME ZONE 'Asia/Taipei')::date,details FROM employee_compensation;
CREATE TABLE insurance_groups (
  id serial PRIMARY KEY, name text NOT NULL, starts date NOT NULL, brackets jsonb NOT NULL,
  UNIQUE(name,starts)
);
CREATE TABLE payroll_periods (month text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE payroll_lines (
  month text REFERENCES payroll_periods, employee_id text REFERENCES employees(id),
  draft jsonb NOT NULL, fingerprint text NOT NULL, settled jsonb, settled_hash text, settled_at timestamptz,
  adjustments jsonb NOT NULL DEFAULT '{}', PRIMARY KEY(month,employee_id)
);
CREATE TABLE payroll_revisions (
  id serial PRIMARY KEY, month text NOT NULL, employee_id text NOT NULL, snapshot jsonb NOT NULL,
  reason text NOT NULL, actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payroll_batches (
  id serial PRIMARY KEY, month text REFERENCES payroll_periods, pay_date date NOT NULL, actor text NOT NULL,
  total bigint NOT NULL, file bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payroll_transfers (
  month text NOT NULL, employee_id text NOT NULL, batch_id integer REFERENCES payroll_batches,
  amount bigint NOT NULL, status text NOT NULL DEFAULT 'exported' CHECK(status IN ('exported','paid','returned')),
  PRIMARY KEY(batch_id,employee_id), FOREIGN KEY(month,employee_id) REFERENCES payroll_lines
);
CREATE UNIQUE INDEX payroll_single_transfer ON payroll_transfers(month,employee_id) WHERE status <> 'returned';
