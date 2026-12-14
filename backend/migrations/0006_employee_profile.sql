ALTER TABLE employees ADD COLUMN nickname varchar(80) NOT NULL DEFAULT '',
  ADD COLUMN national_id varchar(32) NOT NULL DEFAULT '',
  ADD COLUMN birthday date;
CREATE UNIQUE INDEX employee_login_email ON employees (lower(trim(email))) WHERE trim(email) <> '';

CREATE TABLE employee_compensation (
  employee_id text PRIMARY KEY REFERENCES employees(id),
  details jsonb NOT NULL
);
CREATE TABLE employee_attachments (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  filename varchar(250) NOT NULL,
  content bytea NOT NULL
);
