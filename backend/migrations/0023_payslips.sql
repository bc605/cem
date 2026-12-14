CREATE TABLE payslip_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  release_day integer NOT NULL CHECK(release_day BETWEEN 1 AND 31)
);
INSERT INTO payslip_settings VALUES(true,5);
CREATE FUNCTION default_payslip_day() RETURNS integer LANGUAGE sql STABLE AS
  'SELECT release_day FROM payslip_settings WHERE singleton';
ALTER TABLE payroll_periods ADD COLUMN release_day integer NOT NULL DEFAULT default_payslip_day() CHECK(release_day BETWEEN 1 AND 31);
ALTER TABLE payroll_lines ADD COLUMN cash_paid_on date, ADD COLUMN cash_paid_by text;

