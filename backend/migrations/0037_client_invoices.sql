CREATE TABLE client_invoice_templates (
  id serial PRIMARY KEY, name text NOT NULL, version integer NOT NULL CHECK(version>0),
  title text NOT NULL, UNIQUE(name,version)
);
INSERT INTO client_invoice_templates(name,version,title)
VALUES ('一般請款',1,'請款單'), ('服務費請款',1,'服務費請款單');

CREATE TABLE client_invoices (
  id serial PRIMARY KEY, department_id integer NOT NULL REFERENCES departments,
  customer_id integer NOT NULL REFERENCES crm_customers, template_id integer NOT NULL REFERENCES client_invoice_templates,
  content jsonb NOT NULL, total numeric(18,2) NOT NULL CHECK(total>0),
  version integer NOT NULL DEFAULT 1, modified_by text NOT NULL, modified_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_invoices_department ON client_invoices(department_id,id DESC);
ALTER TABLE finance_vouchers ALTER COLUMN claim_id DROP NOT NULL,
  ADD COLUMN invoice_id integer REFERENCES client_invoices, DROP CONSTRAINT finance_vouchers_kind_check,
  ADD CHECK ((kind IN ('post','payment') AND claim_id IS NOT NULL AND invoice_id IS NULL)
          OR (kind IN ('receivable','receipt') AND invoice_id IS NOT NULL AND claim_id IS NULL));
CREATE UNIQUE INDEX finance_one_receivable ON finance_vouchers(invoice_id) WHERE kind='receivable';
INSERT INTO finance_subjects VALUES ('receivable','應收帳款',true),('revenue','營業收入',true);
CREATE TABLE finance_receivables (
  invoice_id integer PRIMARY KEY REFERENCES client_invoices, voucher_id integer NOT NULL UNIQUE REFERENCES finance_vouchers,
  original numeric(18,2) NOT NULL CHECK(original>0), outstanding numeric(18,2) NOT NULL CHECK(outstanding BETWEEN 0 AND original)
);
ALTER TABLE finance_payments ALTER COLUMN claim_id DROP NOT NULL, ADD COLUMN invoice_id integer REFERENCES finance_receivables,
  ADD CHECK(num_nonnulls(claim_id,invoice_id)=1);
ALTER TABLE finance_bank_lines ADD COLUMN direction text NOT NULL DEFAULT 'out' CHECK(direction IN ('in','out'));
