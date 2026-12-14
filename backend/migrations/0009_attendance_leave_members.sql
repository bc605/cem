ALTER TABLE attendance_leave_entries
  ADD COLUMN member_key text,
  ADD COLUMN member_name text,
  ADD COLUMN member_rule jsonb,
  ADD CHECK ((member_key IS NULL AND member_name IS NULL AND member_rule IS NULL)
          OR (member_key IS NOT NULL AND member_name IS NOT NULL AND member_rule IS NOT NULL));
