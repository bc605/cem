ALTER TABLE employees ADD COLUMN position_id integer REFERENCES positions(id),
  ADD COLUMN is_team_leader boolean NOT NULL DEFAULT false,
  ADD COLUMN is_department_head boolean NOT NULL DEFAULT false;
UPDATE employees e SET position_id=p.id, title=p.name
FROM (SELECT name,min(id) AS id FROM positions GROUP BY name HAVING count(*)=1) p
WHERE trim(e.title)=p.name;
ALTER TABLE audit_events ADD COLUMN effective_date date;
