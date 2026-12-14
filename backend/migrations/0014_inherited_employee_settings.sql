-- Keep legacy scheduled changes until the first explicit employee assignment takes effect.
ALTER TABLE employee_attendance_access ADD COLUMN inherited boolean NOT NULL DEFAULT false;
ALTER TABLE employee_annual_rules ADD COLUMN inherited boolean NOT NULL DEFAULT false;

UPDATE employee_attendance_access a SET inherited=true WHERE NOT EXISTS (
  SELECT 1 FROM audit_events e WHERE e.entity_type='employee_attendance'
    AND e.entity_id=a.employee_id AND e.after_summary->>'starts'=a.starts::text
);
UPDATE employee_annual_rules a SET inherited=true WHERE NOT EXISTS (
  SELECT 1 FROM audit_events e WHERE e.entity_type='employee_attendance'
    AND e.entity_id=a.employee_id AND e.after_summary->>'starts'=a.starts::text
);
