CREATE TABLE employee_schedule_days (
  id serial PRIMARY KEY,
  employee_id varchar(32) NOT NULL REFERENCES employees(id),
  duty_id integer NOT NULL REFERENCES attendance_settings(id),
  work_date date NOT NULL,
  kind text NOT NULL CHECK(kind IN ('work','rest')),
  status text NOT NULL CHECK(status IN ('draft','pending','published','rejected')),
  reason text NOT NULL DEFAULT '',
  opinion text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX employee_schedule_active_day ON employee_schedule_days(employee_id,work_date)
  WHERE status IN ('draft','pending','published');
