-- Existing identities and permissions are unchanged until a deliberate per-account cutover.
ALTER TABLE admin_accounts ADD COLUMN independent_reset_required boolean NOT NULL DEFAULT false;
ALTER TABLE admin_accounts ADD CONSTRAINT admin_independent_reset_disabled
 CHECK (NOT independent_reset_required OR (NOT enabled AND employee_id IS NULL));
