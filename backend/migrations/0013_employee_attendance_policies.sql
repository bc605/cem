CREATE TABLE annual_rules (
  id serial PRIMARY KEY, name text NOT NULL, starts date NOT NULL,
  config jsonb NOT NULL, revision integer NOT NULL DEFAULT 1,
  UNIQUE(name,starts)
);
CREATE TABLE employee_annual_rules (
  employee_id text NOT NULL REFERENCES employees(id), starts date NOT NULL,
  rule_id integer REFERENCES annual_rules(id),
  PRIMARY KEY(employee_id,starts)
);
CREATE TABLE employee_attendance_access (
  employee_id text NOT NULL REFERENCES employees(id), starts date NOT NULL,
  points int[] NOT NULL, leaves int[] NOT NULL, revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY(employee_id,starts)
);
INSERT INTO annual_rules(name,starts,config,revision)
SELECT d.name || '特休 (' || p.department_id || ')',p.starts,p.config,p.revision
FROM department_annual_policies p JOIN departments d ON d.id=p.department_id;
INSERT INTO employee_annual_rules
SELECT e.id,p.starts,r.id FROM department_annual_policies p JOIN departments d ON d.id=p.department_id
JOIN annual_rules r ON r.name=d.name || '特休 (' || p.department_id || ')' AND r.starts=p.starts
JOIN employees e ON e.department_id=p.department_id;
WITH boundaries AS (
  SELECT employee_id,starts FROM attendance_assignments UNION
  SELECT employee_id,ends+1 FROM attendance_assignments WHERE ends IS NOT NULL
)
INSERT INTO employee_attendance_access(employee_id,starts,points,leaves)
SELECT b.employee_id,b.starts,
 ARRAY(SELECT jsonb_array_elements_text(s.config->'points')::int),
 ARRAY(SELECT jsonb_array_elements_text(s.config->'leaves')::int)
FROM boundaries b LEFT JOIN attendance_assignments a ON a.employee_id=b.employee_id AND a.starts<=b.starts AND (a.ends IS NULL OR a.ends>=b.starts)
LEFT JOIN attendance_settings s ON s.id=a.duty_id;
