DO $$
DECLARE job_name text; job_code text;
BEGIN
  FOR job_name IN SELECT DISTINCT trim(title) FROM employees WHERE trim(title) <> '' LOOP
    IF NOT EXISTS (SELECT 1 FROM positions WHERE name=job_name) THEN
      LOOP
        SELECT string_agg(chr(65+floor(random()*26)::int),'') || '_' || lpad(floor(random()*10000)::text,4,'0')
          INTO job_code FROM generate_series(1,4);
        INSERT INTO positions(code,name) VALUES(job_code,job_name) ON CONFLICT (code) DO NOTHING;
        EXIT WHEN FOUND;
      END LOOP;
    END IF;
  END LOOP;
END $$;
UPDATE employees e SET position_id=p.id, title=p.name
FROM (SELECT name,min(id) AS id FROM positions GROUP BY name HAVING count(*)=1) p
WHERE e.position_id IS NULL AND trim(e.title)=p.name;
UPDATE audit_events a SET effective_date=e.hire_date
FROM employees e WHERE a.entity_type='employee' AND a.entity_id=e.id AND a.action='create';

CREATE TABLE pending_employment_changes (
  id serial PRIMARY KEY,
  employee_id varchar(32) NOT NULL REFERENCES employees(id), effective_date date NOT NULL,
  patch jsonb NOT NULL, actor text NOT NULL, reason text NOT NULL, error text NOT NULL DEFAULT '',
  before_summary jsonb NOT NULL, after_summary jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pending_employment_due ON pending_employment_changes(effective_date,id) WHERE error='';
