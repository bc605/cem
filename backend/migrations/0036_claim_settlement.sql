CREATE TABLE finance_accounts (
 id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies, name text NOT NULL,
 currency char(3) NOT NULL, opening numeric(18,2) NOT NULL, opened date NOT NULL,
 version integer NOT NULL DEFAULT 1, UNIQUE(company_id,name,currency)
);
CREATE TABLE finance_account_departments (
 account_id integer NOT NULL REFERENCES finance_accounts, department_id integer NOT NULL REFERENCES departments,
 PRIMARY KEY(account_id,department_id)
);
CREATE TABLE finance_periods (company_id integer REFERENCES companies, month date NOT NULL, closed boolean NOT NULL DEFAULT false, PRIMARY KEY(company_id,month));
CREATE TABLE finance_subjects (code text PRIMARY KEY, name text NOT NULL, active boolean NOT NULL DEFAULT true);
INSERT INTO finance_subjects VALUES ('expense','營業費用',true),('payable','應付帳款',true),('bank','銀行存款',true);
CREATE TABLE finance_vouchers (
 id serial PRIMARY KEY, claim_id integer NOT NULL REFERENCES expense_claims, kind text NOT NULL CHECK(kind IN ('post','payment')),
 business_date date NOT NULL, actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX finance_one_post ON finance_vouchers(claim_id) WHERE kind='post';
CREATE TABLE finance_entries (
 voucher_id integer NOT NULL REFERENCES finance_vouchers, item integer NOT NULL,
 debit text NOT NULL REFERENCES finance_subjects, credit text NOT NULL REFERENCES finance_subjects,
 amount numeric(18,2) NOT NULL CHECK(amount>0), department_id integer NOT NULL REFERENCES departments,
 project_id integer REFERENCES crm_projects, PRIMARY KEY(voucher_id,item), CHECK(debit<>credit)
);
CREATE TABLE finance_payables (
 claim_id integer PRIMARY KEY REFERENCES expense_claims, voucher_id integer NOT NULL UNIQUE REFERENCES finance_vouchers,
 original numeric(18,2) NOT NULL CHECK(original>0), outstanding numeric(18,2) NOT NULL CHECK(outstanding BETWEEN 0 AND original)
);
CREATE TABLE finance_payments (
 id serial PRIMARY KEY, account_id integer NOT NULL REFERENCES finance_accounts, claim_id integer NOT NULL REFERENCES finance_payables,
 voucher_id integer NOT NULL UNIQUE REFERENCES finance_vouchers, amount numeric(18,2) NOT NULL CHECK(amount>0)
);
CREATE INDEX finance_payments_account ON finance_payments(account_id);
CREATE TABLE finance_bank_lines (
 id serial PRIMARY KEY, account_id integer NOT NULL REFERENCES finance_accounts, reference text NOT NULL,
 bank_date date NOT NULL, amount numeric(18,2) NOT NULL CHECK(amount>0), imported_by text NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT now(), UNIQUE(account_id,reference)
);
CREATE TABLE finance_matches (
 id serial PRIMARY KEY, line_id integer NOT NULL REFERENCES finance_bank_lines, payment_id integer NOT NULL REFERENCES finance_payments,
 matched_by text NOT NULL, matched_at timestamptz NOT NULL DEFAULT now(), undone_by text, undone_at timestamptz, reason text
);
CREATE UNIQUE INDEX finance_current_line ON finance_matches(line_id) WHERE undone_at IS NULL;
CREATE UNIQUE INDEX finance_current_payment ON finance_matches(payment_id) WHERE undone_at IS NULL;
CREATE TABLE finance_commands (actor text NOT NULL, retry_key text NOT NULL, input jsonb NOT NULL, result jsonb, PRIMARY KEY(actor,retry_key));
CREATE VIEW finance_claim_state AS SELECT claim_id, 'posted'::text AS posting,
 CASE WHEN outstanding=0 THEN 'settled' WHEN outstanding=original THEN 'unpaid' ELSE 'partial' END AS settlement,
 original,outstanding FROM finance_payables;
