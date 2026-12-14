ALTER TABLE companies ADD COLUMN seed_key text UNIQUE;
ALTER TABLE departments ADD COLUMN seed_key text UNIQUE;
ALTER TABLE teams ADD COLUMN seed_key text UNIQUE;

-- Original employee creation records survive renames and later personnel transfers.
WITH seeded AS (
  SELECT DISTINCT ON (entity_id) entity_id, after_summary AS original
  FROM audit_events WHERE action = 'create' AND entity_type = 'employee'
    AND entity_id IN ('DEMO_MGR','DEMO_HR','DEMO_SCHED','DEMO_SERVICE')
  ORDER BY entity_id, id
)
UPDATE companies SET seed_key = 'DEMO_HIKARI'
WHERE id = (SELECT (original->>'companyId')::int FROM seeded ORDER BY entity_id LIMIT 1);

UPDATE departments d SET seed_key = CASE a.entity_id WHEN 'DEMO_HR' THEN 'DEMO_HR' ELSE 'DEMO_OPS' END
FROM audit_events a WHERE a.entity_type = 'employee' AND a.action = 'create'
  AND a.entity_id IN ('DEMO_HR','DEMO_MGR') AND d.id = (a.after_summary->>'departmentId')::int;

UPDATE teams t SET seed_key = a.entity_id
FROM audit_events a WHERE a.entity_type = 'employee' AND a.action = 'create'
  AND a.entity_id IN ('DEMO_SCHED','DEMO_SERVICE') AND t.id = (a.after_summary->>'teamId')::int;
UPDATE teams SET seed_key = 'DEMO_SCHEDULE' WHERE seed_key = 'DEMO_SCHED';
