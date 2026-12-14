-- Record already-equivalent grants too, so a subsequent import cannot restore a deliberate revocation.
ALTER TABLE legacy_admin_grant_imports ALTER COLUMN assignment_id DROP NOT NULL;
