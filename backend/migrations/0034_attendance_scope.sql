ALTER TABLE attendance_settings ADD COLUMN company_id integer REFERENCES companies, ADD COLUMN department_id integer REFERENCES departments,
 ADD COLUMN retired_on date, ADD CHECK (department_id IS NULL OR company_id IS NOT NULL);
ALTER TABLE annual_rules ADD COLUMN company_id integer REFERENCES companies, ADD COLUMN department_id integer REFERENCES departments,
 ADD CHECK (department_id IS NULL OR company_id IS NOT NULL);
-- Pre-scope installations with one company have an unambiguous owner.
UPDATE attendance_settings SET company_id=(SELECT min(id) FROM companies) WHERE (SELECT count(*) FROM companies)=1;
UPDATE annual_rules SET company_id=(SELECT min(id) FROM companies) WHERE (SELECT count(*) FROM companies)=1;
ALTER TABLE annual_rules DROP CONSTRAINT annual_rules_name_starts_key;
CREATE UNIQUE INDEX annual_rule_owner_name_date ON annual_rules(coalesce(company_id,0),coalesce(department_id,0),name,starts);

