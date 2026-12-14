CREATE TABLE crm_customers (
  id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies,
  name text NOT NULL, billing_name text NOT NULL DEFAULT '', contact text NOT NULL DEFAULT '',
  contact_info text NOT NULL DEFAULT '', customer_type text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1, UNIQUE(company_id,name)
);
CREATE TABLE crm_projects (
  id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies,
  department_id integer NOT NULL REFERENCES departments, customer_id integer REFERENCES crm_customers,
  name text NOT NULL, notes text NOT NULL DEFAULT '', active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1, UNIQUE(company_id,name)
);
CREATE TABLE expense_claims (
  id serial PRIMARY KEY, employee_id text NOT NULL REFERENCES employees,
  company_id integer NOT NULL REFERENCES companies, department_id integer NOT NULL REFERENCES departments,
  expense_date date NOT NULL, version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','returned','approved','withdrawn')),
  content jsonb NOT NULL
);
CREATE INDEX expense_claim_owner_date ON expense_claims(employee_id,expense_date DESC,id DESC);
CREATE INDEX expense_claim_review_date ON expense_claims(company_id,department_id,status,expense_date DESC,id DESC);
CREATE TABLE expense_evidence (
  id serial PRIMARY KEY, claim_id integer NOT NULL REFERENCES expense_claims, filename text NOT NULL,
  media_type text NOT NULL, content bytea NOT NULL
);
CREATE TABLE expense_history (
  claim_id integer NOT NULL REFERENCES expense_claims, version integer NOT NULL, actor text NOT NULL REFERENCES employees,
  action text NOT NULL, status text NOT NULL, reason text NOT NULL DEFAULT '', occurred_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb NOT NULL, PRIMARY KEY(claim_id,version)
);
CREATE TABLE expense_submissions (
  actor text NOT NULL REFERENCES employees, retry_key text NOT NULL, claim_id integer NOT NULL REFERENCES expense_claims,
  input_version integer NOT NULL, result jsonb NOT NULL, PRIMARY KEY(actor,retry_key)
);
