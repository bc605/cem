CREATE TABLE service_assets(id serial PRIMARY KEY,kind text NOT NULL CHECK(kind IN ('domain','subscription')),
 department_id integer NOT NULL REFERENCES departments,name text NOT NULL,provider text NOT NULL,owner_id text NOT NULL REFERENCES employees,
 due date NOT NULL,remind_days int NOT NULL CHECK(remind_days BETWEEN 0 AND 365),active boolean NOT NULL DEFAULT true,
 content jsonb NOT NULL,version integer NOT NULL DEFAULT 1,renewal_version integer NOT NULL DEFAULT 1,
 UNIQUE(department_id,kind,name));
CREATE INDEX service_assets_expiry ON service_assets(due) WHERE active;
CREATE TABLE service_asset_history(asset_id int REFERENCES service_assets,version int NOT NULL,actor text NOT NULL,at timestamptz NOT NULL DEFAULT now(),
 action text NOT NULL,snapshot jsonb NOT NULL,PRIMARY KEY(asset_id,version));
CREATE TABLE service_asset_notices(asset_id int REFERENCES service_assets,renewal_version int NOT NULL,recipient text NOT NULL REFERENCES employees,
 notice_id int REFERENCES employee_publications,PRIMARY KEY(asset_id,renewal_version,recipient));
