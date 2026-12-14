ALTER TABLE expense_history ADD COLUMN admin_actor_id integer REFERENCES admin_accounts;
ALTER TABLE expense_history ADD COLUMN admin_login text;
ALTER TABLE expense_history ADD CHECK (admin_actor_id IS NULL OR (actor IS NULL AND admin_login IS NOT NULL));
