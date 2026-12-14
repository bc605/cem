ALTER TABLE employees
  ADD COLUMN job_grade text NOT NULL DEFAULT '',
  ADD COLUMN departure_date date CHECK (departure_date >= hire_date),
  ADD COLUMN company_email text NOT NULL DEFAULT '',
  ADD COLUMN telegram text NOT NULL DEFAULT '';
