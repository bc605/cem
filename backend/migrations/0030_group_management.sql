-- The originating company keeps unassigned groups visible to their administrators.
ALTER TABLE permission_groups ADD COLUMN created_for_company_id integer REFERENCES companies;
CREATE INDEX admin_group_assignments_group_company ON admin_group_assignments(group_id,company_id);
