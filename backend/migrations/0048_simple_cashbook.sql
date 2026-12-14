-- New cashbook; no changes to old balances, permissions, or ledger.
CREATE TABLE simple_cash_accounts (
 id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies, name text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('bank','cash')), opened_on date NOT NULL,
 opening_balance bigint NOT NULL, active boolean NOT NULL DEFAULT true, UNIQUE(id,company_id)
);
CREATE UNIQUE INDEX simple_cash_account_name ON simple_cash_accounts(company_id,lower(trim(name)));
CREATE TABLE simple_cash_subjects (
 id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies, name text NOT NULL,
 direction text NOT NULL CHECK(direction IN ('income','expense')), active boolean NOT NULL DEFAULT true, UNIQUE(id,company_id)
);
CREATE UNIQUE INDEX simple_cash_subject_name ON simple_cash_subjects(company_id,direction,lower(trim(name)));
CREATE TABLE simple_cash_entries (
 id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies, department_id integer,
 account_id integer NOT NULL, subject_id integer NOT NULL, occurred_on date NOT NULL,
 direction text NOT NULL CHECK(direction IN ('income','expense')), amount bigint NOT NULL CHECK(amount>0),
 description text NOT NULL, counterparty text NOT NULL DEFAULT '', reference text NOT NULL DEFAULT '',
 status text NOT NULL CHECK(status IN ('draft','posted','void')), version integer NOT NULL DEFAULT 1,
 reversal_of integer UNIQUE, created_by integer NOT NULL REFERENCES admin_accounts, created_at timestamptz NOT NULL DEFAULT now(),
 posted_by integer REFERENCES admin_accounts, posted_at timestamptz, UNIQUE(id,company_id),
 FOREIGN KEY(department_id,company_id) REFERENCES departments(id,company_id),
 FOREIGN KEY(account_id,company_id) REFERENCES simple_cash_accounts(id,company_id),
 FOREIGN KEY(subject_id,company_id) REFERENCES simple_cash_subjects(id,company_id),
 FOREIGN KEY(reversal_of,company_id) REFERENCES simple_cash_entries(id,company_id),
 CHECK((status='posted')=(posted_at IS NOT NULL AND posted_by IS NOT NULL)), CHECK(reversal_of IS NULL OR status='posted')
);
CREATE INDEX simple_cash_month ON simple_cash_entries(company_id,occurred_on,id);
CREATE INDEX simple_cash_balance ON simple_cash_entries(account_id,occurred_on) WHERE status='posted';
CREATE TABLE simple_cash_reconciliations (
 id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies, account_id integer NOT NULL,
 checked_on date NOT NULL, recorded_balance bigint NOT NULL, actual_balance bigint NOT NULL, reason text NOT NULL,
 checked_by integer NOT NULL REFERENCES admin_accounts, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(account_id,company_id) REFERENCES simple_cash_accounts(id,company_id)
);
