CREATE TABLE attendance_work_logs (
  employee_id text NOT NULL REFERENCES employees(id),
  work_date date NOT NULL,
  completed text NOT NULL,
  issues text NOT NULL,
  next_step text NOT NULL,
  attachments jsonb NOT NULL,
  actor text NOT NULL,
  proxy_reason text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(employee_id,work_date)
);
