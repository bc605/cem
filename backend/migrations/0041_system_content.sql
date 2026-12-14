ALTER TABLE employee_publications ADD COLUMN state text NOT NULL DEFAULT 'published' CHECK(state IN ('draft','published','withdrawn')),
 ADD COLUMN department_id int REFERENCES departments, ADD COLUMN team_id int REFERENCES teams,
 ADD COLUMN revision int NOT NULL DEFAULT 1, ADD COLUMN edition int NOT NULL DEFAULT 1,
 ADD COLUMN previous_id int UNIQUE REFERENCES employee_publications,
 ADD COLUMN attachment_name text,ADD COLUMN attachment bytea,ADD COLUMN use_targets boolean NOT NULL DEFAULT false;
CREATE TABLE publication_targets(publication_id int REFERENCES employee_publications,employee_id text REFERENCES employees,PRIMARY KEY(publication_id,employee_id));
ALTER TABLE employee_feedback ADD COLUMN status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','handling','closed')), ADD COLUMN revision int NOT NULL DEFAULT 1;
CREATE TABLE feedback_actions(feedback_id int REFERENCES employee_feedback,version int NOT NULL,action text NOT NULL,actor text NOT NULL,body text NOT NULL,at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(feedback_id,version));
CREATE TABLE office_calendar(id serial PRIMARY KEY,company_id int NOT NULL REFERENCES companies,department_id int REFERENCES departments,team_id int REFERENCES teams,
 title text NOT NULL,body text NOT NULL,starts timestamptz NOT NULL,ends timestamptz NOT NULL,cancelled boolean NOT NULL DEFAULT false,version int NOT NULL DEFAULT 1,CHECK(ends>=starts));
CREATE TABLE office_events(id serial PRIMARY KEY, company_id int NOT NULL REFERENCES companies,department_id int REFERENCES departments,actor text NOT NULL,module text NOT NULL,
 action text NOT NULL,record_id text NOT NULL,summary text NOT NULL,at timestamptz NOT NULL DEFAULT now());
CREATE INDEX office_events_company_date ON office_events(company_id,at DESC);
