CREATE TABLE department_annual_policies (
  department_id integer NOT NULL REFERENCES departments(id),
  starts date NOT NULL,
  config jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY (department_id, starts)
);
CREATE TABLE leave_proofs (
  id serial PRIMARY KEY,
  filename text NOT NULL,
  media_type text NOT NULL,
  content bytea NOT NULL
);
ALTER TABLE attendance_leave_entries ADD COLUMN proof_id integer REFERENCES leave_proofs(id);
