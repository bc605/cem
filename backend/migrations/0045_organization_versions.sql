-- Shared by the legacy and v2 writers, so stale forms cannot undo an intervening edit.
CREATE FUNCTION bump_org_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END $$;

ALTER TABLE companies ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE departments ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE teams ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE positions ADD COLUMN version integer NOT NULL DEFAULT 1;
CREATE TRIGGER company_version BEFORE UPDATE ON companies FOR EACH ROW EXECUTE FUNCTION bump_org_version();
CREATE TRIGGER department_version BEFORE UPDATE ON departments FOR EACH ROW EXECUTE FUNCTION bump_org_version();
CREATE TRIGGER team_version BEFORE UPDATE ON teams FOR EACH ROW EXECUTE FUNCTION bump_org_version();
CREATE TRIGGER position_version BEFORE UPDATE ON positions FOR EACH ROW EXECUTE FUNCTION bump_org_version();
