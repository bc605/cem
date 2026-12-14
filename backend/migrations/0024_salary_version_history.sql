CREATE TABLE salary_version_history (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  starts date NOT NULL,
  details jsonb NOT NULL,
  actor text,
  changed_at timestamptz
);
CREATE INDEX salary_version_history_employee ON salary_version_history(employee_id, starts DESC, id DESC);
INSERT INTO salary_version_history(employee_id, starts, details)
SELECT employee_id, starts, details FROM salary_versions;
