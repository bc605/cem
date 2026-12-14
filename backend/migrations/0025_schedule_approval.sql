ALTER TABLE employee_schedule_days DROP CONSTRAINT employee_schedule_days_status_check;
ALTER TABLE employee_schedule_days ADD CHECK (status IN ('draft','pending','approved','published','rejected','superseded'));
DROP INDEX employee_schedule_active_day;
CREATE UNIQUE INDEX employee_schedule_proposed_day ON employee_schedule_days(employee_id,work_date)
  WHERE status IN ('draft','pending','approved');
CREATE UNIQUE INDEX employee_schedule_published_day ON employee_schedule_days(employee_id,work_date) WHERE status='published';
