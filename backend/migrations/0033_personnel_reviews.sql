ALTER TABLE attendance_punches ADD COLUMN correction_id integer UNIQUE REFERENCES employee_punch_requests;
ALTER TABLE attendance_punches ALTER COLUMN point_id DROP NOT NULL;
ALTER TABLE attendance_punches ADD CHECK (point_id IS NOT NULL OR (method='correction' AND correction_id IS NOT NULL));
ALTER TABLE attendance_work_logs ADD COLUMN id serial UNIQUE,
  ADD COLUMN status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','returned')),
  ADD COLUMN review_reason text NOT NULL DEFAULT '';
