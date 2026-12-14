ALTER TABLE positions DROP COLUMN company_id;
ALTER TABLE positions ADD CONSTRAINT positions_code_key UNIQUE (code);
