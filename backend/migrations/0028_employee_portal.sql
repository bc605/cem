-- Local administrative reviews have no employee identity.
ALTER TABLE expense_history ALTER COLUMN actor DROP NOT NULL;

CREATE TABLE employee_publications (
  id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies,
  recipient text REFERENCES employees, kind text NOT NULL CHECK(kind IN ('message','announcement','handbook')),
  title text NOT NULL, body text NOT NULL, requires_ack boolean NOT NULL DEFAULT false,
  published_at timestamptz NOT NULL DEFAULT now(), ends_at timestamptz
);
CREATE TABLE employee_publication_reads (
  employee_id text NOT NULL REFERENCES employees, publication_id integer NOT NULL REFERENCES employee_publications,
  read_at timestamptz NOT NULL DEFAULT now(), acknowledged_at timestamptz, PRIMARY KEY(employee_id,publication_id)
);
CREATE TABLE employee_feedback (
  id serial PRIMARY KEY, employee_id text NOT NULL REFERENCES employees, body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE employee_notice_preferences (
  employee_id text PRIMARY KEY REFERENCES employees, categories text[] NOT NULL
);
CREATE TABLE employee_punch_requests (
  id serial PRIMARY KEY, employee_id text NOT NULL REFERENCES employees, work_date date NOT NULL,
  action text NOT NULL CHECK(action IN ('in','out')), requested_at timestamptz NOT NULL, reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','withdrawn')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX employee_punch_request_open ON employee_punch_requests(employee_id,work_date,action) WHERE status IN ('pending','approved');
