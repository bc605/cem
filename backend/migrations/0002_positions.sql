CREATE TABLE positions (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  code text NOT NULL,
  name text NOT NULL,
  UNIQUE (company_id, code)
);
