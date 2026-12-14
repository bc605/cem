ALTER TABLE payroll_periods ADD COLUMN auto_generated boolean NOT NULL DEFAULT false;
ALTER TABLE payroll_transfers ADD COLUMN bank_hash text;
CREATE TABLE payroll_corrections (
  id serial PRIMARY KEY, source_month text NOT NULL, target_month text NOT NULL,
  employee_id text NOT NULL, source_hash text NOT NULL, snapshot jsonb NOT NULL,
  amount integer NOT NULL, reason text NOT NULL, actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(source_month, employee_id) REFERENCES payroll_lines,
  CHECK(target_month > source_month)
);
CREATE INDEX payroll_corrections_target ON payroll_corrections(target_month,employee_id);
