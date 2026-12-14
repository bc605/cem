-- Runs between 0002_positions and 0003, including on databases already past 0003.
-- Keep the first ID for each code. Only rows that would collide receive a new code.
DO $$
DECLARE
  item record;
  candidate text;
BEGIN
  LOCK TABLE positions IN SHARE ROW EXCLUSIVE MODE;
  FOR item IN
    SELECT id, code FROM (
      SELECT id, code, row_number() OVER (PARTITION BY code ORDER BY id) AS occurrence
      FROM positions
    ) ranked WHERE occurrence > 1 ORDER BY id
  LOOP
    LOOP
      candidate := upper(substr(translate(md5(random()::text), '0123456789', 'ghijklmnop'), 1, 4))
        || '_' || lpad(floor(random() * 10000)::int::text, 4, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM positions WHERE code = candidate);
    END LOOP;
    UPDATE positions SET code = candidate WHERE id = item.id;
    INSERT INTO audit_events(actor, action, entity_type, entity_id, before_summary, after_summary, reason)
    VALUES ('migration', 'update', 'position', item.id::text, jsonb_build_object('code', item.code),
            jsonb_build_object('code', candidate), '合併公司職務代碼範圍');
  END LOOP;
END $$;
