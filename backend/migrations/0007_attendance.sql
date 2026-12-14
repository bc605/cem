CREATE TABLE attendance_settings (
  id serial PRIMARY KEY,
  code text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  kind text NOT NULL CHECK (kind IN ('point','leave','duty')),
  name text NOT NULL,
  starts date NOT NULL,
  ends date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','retired')),
  config jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  CHECK (ends IS NULL OR ends >= starts),
  UNIQUE(code,version)
);
CREATE TABLE attendance_assignments (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  duty_id integer NOT NULL REFERENCES attendance_settings(id),
  starts date NOT NULL,
  ends date,
  CHECK (ends IS NULL OR ends >= starts),
  UNIQUE(employee_id,starts)
);
CREATE TABLE attendance_punches (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  work_date date NOT NULL,
  action text NOT NULL CHECK(action IN ('in','out')),
  duty_id integer NOT NULL REFERENCES attendance_settings(id),
  point_id integer NOT NULL REFERENCES attendance_settings(id),
  method text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(employee_id,work_date,action)
);
CREATE TABLE attendance_leave_entries (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  duty_id integer NOT NULL REFERENCES attendance_settings(id),
  leave_id integer NOT NULL REFERENCES attendance_settings(id),
  work_date date NOT NULL,
  start_min integer NOT NULL,
  end_min integer NOT NULL CHECK(end_min > start_min),
  minutes integer NOT NULL CHECK(minutes > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','withdrawn')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attendance_leave_employee_date ON attendance_leave_entries(employee_id,work_date);
