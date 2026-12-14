ALTER TABLE departments ADD COLUMN parent_department_id integer,
  ADD FOREIGN KEY (parent_department_id,company_id) REFERENCES departments(id,company_id),
  ADD CHECK (parent_department_id IS DISTINCT FROM id);
CREATE INDEX department_parent_idx ON departments(parent_department_id);
ALTER TABLE admin_group_assignments ADD COLUMN enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE admin_assignment_departments ADD COLUMN include_descendants boolean NOT NULL DEFAULT false;

-- Keep pre-v0.3 single-company groups manageable after their last assignment is revoked.
UPDATE permission_groups g SET created_for_company_id=s.company_id FROM
  (SELECT group_id,min(company_id) AS company_id FROM admin_group_assignments
   GROUP BY group_id HAVING count(DISTINCT company_id)=1) s
  WHERE g.created_for_company_id IS NULL AND g.id=s.group_id;

CREATE VIEW admin_effective_grants AS
WITH RECURSIVE expanded(assignment_id,company_id,department_id,include_descendants) AS (
  SELECT d.assignment_id,d.company_id,d.department_id,d.include_descendants
  FROM admin_assignment_departments d JOIN admin_group_assignments a ON a.id=d.assignment_id
  WHERE a.enabled AND NOT a.company_wide
  UNION
  SELECT e.assignment_id,e.company_id,d.id,true FROM expanded e JOIN departments d
    ON d.company_id=e.company_id AND d.parent_department_id=e.department_id
  WHERE e.include_descendants
), scopes AS (
  SELECT id,company_id,NULL::integer AS department_id,true AS include_descendants
    FROM admin_group_assignments WHERE enabled AND company_wide
  UNION ALL SELECT * FROM expanded
)
SELECT a.account_id,s.company_id,s.department_id,p.permission,bool_or(s.include_descendants) AS inheritable
 FROM scopes s JOIN admin_group_assignments a ON a.id=s.id
 JOIN admin_accounts u ON u.id=a.account_id AND u.enabled
 JOIN permission_groups g ON g.id=a.group_id AND g.enabled
 JOIN group_permissions p ON p.group_id=g.id
 GROUP BY a.account_id,s.company_id,s.department_id,p.permission;

CREATE TABLE legacy_admin_grant_imports (
  legacy_grant_id integer NOT NULL, account_id integer NOT NULL REFERENCES admin_accounts,
  assignment_id integer NOT NULL REFERENCES admin_group_assignments,
  PRIMARY KEY (legacy_grant_id,account_id)
);
