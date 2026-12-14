CREATE TABLE work_log_files (
  id serial PRIMARY KEY,
  employee_id text NOT NULL,
  work_date date NOT NULL,
  name text NOT NULL,
  content bytea NOT NULL,
  FOREIGN KEY (employee_id,work_date) REFERENCES attendance_work_logs(employee_id,work_date)
);
CREATE INDEX work_log_files_day ON work_log_files(employee_id,work_date,id);
