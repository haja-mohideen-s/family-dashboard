-- Family Dashboard schema. Dates are 'YYYY-MM-DD' (Singapore), instants are UTC ISO strings,
-- money is integer cents. No bank, card or account numbers are stored anywhere.

CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  colour TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('adult', 'child')),
  google_email TEXT UNIQUE,
  school_level TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  assignee_id INTEGER NOT NULL REFERENCES members(id),
  child_tag_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  due_at TEXT,
  due_all_day INTEGER NOT NULL DEFAULT 0,
  reminder_at TEXT, -- phase 2 (Telegram)
  repeat TEXT NOT NULL DEFAULT 'none',
  is_important INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  done_by_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  done_at TEXT,
  trip_id INTEGER REFERENCES trips(id) ON DELETE SET NULL,
  family_event_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX tasks_open ON tasks (done_at, due_at);
CREATE INDEX tasks_trip ON tasks (trip_id);

CREATE TABLE fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payee TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '',
  child_tag_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  amount_cents INTEGER NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'termly', 'yearly', 'oneoff')),
  due_day INTEGER,
  due_date TEXT,
  method TEXT NOT NULL,
  is_auto_debit INTEGER NOT NULL DEFAULT 0,
  last_paid_date TEXT,
  current_due TEXT,
  ask_again_on TEXT,
  notes TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0,
  payments_event_id TEXT
);

CREATE TABLE fee_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fee_id INTEGER NOT NULL REFERENCES fees(id) ON DELETE CASCADE,
  cycle_due TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  paid_on TEXT NOT NULL,
  confirmed_by_id INTEGER NOT NULL REFERENCES members(id)
);
CREATE INDEX fee_payments_fee ON fee_payments (fee_id);

CREATE TABLE grocery_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  added_by_id INTEGER NOT NULL REFERENCES members(id),
  is_checked INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT,
  is_usual INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX grocery_name ON grocery_items (lower(name));

CREATE TABLE goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  owner_member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  target_date TEXT,
  why TEXT NOT NULL DEFAULT '',
  review_date TEXT
);

CREATE TABLE milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  target_date TEXT,
  is_done INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX milestones_goal ON milestones (goal_id);

CREATE TABLE trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  destination TEXT NOT NULL DEFAULT '',
  start TEXT,
  "end" TEXT,
  status TEXT NOT NULL CHECK (status IN ('idea', 'planning', 'booked', 'done')),
  budget_cents INTEGER,
  family_event_id TEXT
);

CREATE TABLE trip_travellers (
  trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (trip_id, member_id)
);

CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  note TEXT,
  date TEXT,
  cost_cents INTEGER
);

-- trip_id NULL = the master packing list each new trip copies.
CREATE TABLE packing_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id INTEGER REFERENCES trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_packed INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX packing_trip ON packing_items (trip_id);

CREATE TABLE pre_trip_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  days_before INTEGER NOT NULL,
  default_assignee_id INTEGER REFERENCES members(id) ON DELETE SET NULL
);

CREATE TABLE school_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL,
  name TEXT NOT NULL,
  start TEXT NOT NULL,
  "end" TEXT NOT NULL,
  is_holiday INTEGER NOT NULL,
  school_event_id TEXT,
  UNIQUE (year, name)
);

CREATE TABLE wall_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE TABLE wall_pairing_codes (
  code TEXT PRIMARY KEY,
  device_name TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Pairing attempts per IP, to slow down guessing.
CREATE TABLE pair_attempts (
  ip TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX pair_attempts_ip ON pair_attempts (ip, at);

-- Feed for polling: every write adds a row.
CREATE TABLE changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topic TEXT NOT NULL,
  by_member_id INTEGER,
  summary TEXT,
  at TEXT NOT NULL
);

CREATE TABLE job_runs (
  job TEXT NOT NULL,
  period_key TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (job, period_key)
);

CREATE TABLE oauth_states (
  state TEXT PRIMARY KEY,
  return_url TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Demo mode only: the calendar lives here instead of Google.
CREATE TABLE demo_events (
  id TEXT PRIMARY KEY,
  calendar TEXT NOT NULL,
  json TEXT NOT NULL
);

-- Reference data for every install.
INSERT INTO school_periods (year, name, start, "end", is_holiday) VALUES
  (2026, 'Year-end holidays', '2026-11-21', '2026-12-31', 1),
  (2027, 'Term I', '2027-01-04', '2027-03-12', 0),
  (2027, 'March holidays', '2027-03-13', '2027-03-21', 1),
  (2027, 'Term II', '2027-03-22', '2027-05-28', 0),
  (2027, 'June holidays', '2027-05-29', '2027-06-27', 1),
  (2027, 'Term III', '2027-06-28', '2027-09-03', 0),
  (2027, 'September holidays', '2027-09-04', '2027-09-12', 1),
  (2027, 'Term IV', '2027-09-13', '2027-11-19', 0),
  (2027, 'Year-end holidays', '2027-11-20', '2027-12-31', 1);

INSERT INTO packing_items (trip_id, name, sort_order) VALUES
  (NULL, 'Passports', 0), (NULL, 'Chargers and adaptor', 1), (NULL, 'Swimwear', 2), (NULL, 'Sunscreen', 3),
  (NULL, 'Medicines and inhaler', 4), (NULL, 'Light jackets for the plane', 5), (NULL, 'Toiletries', 6),
  (NULL, 'Snacks for the flight', 7), (NULL, 'Local cash', 8), (NULL, 'Books and headphones for the kids', 9);

INSERT INTO pre_trip_templates (title, days_before) VALUES
  ('Check passports are valid 6 months past return', 30),
  ('Buy travel insurance', 14),
  ('Book airport transport', 3),
  ('Ask a neighbour to collect parcels', 2);
