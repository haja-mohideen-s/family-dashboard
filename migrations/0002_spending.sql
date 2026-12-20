-- Spending: bank transactions imported from a text file, tagged with categories and free tags.
-- Money is integer cents in SGD, always positive; `direction` says which way it went.
-- Descriptions are masked on import: any long run of digits becomes ••••1234.
-- Only the last 12 months are kept (the 15-minute job deletes older rows).

-- One list for categories and tags. A transaction has at most one category and any number of tags.
-- role (categories only): 'spending' counts as money out, 'income' as money in,
-- 'excluded' is left out of totals (transfers between your own accounts, card bill payments).
CREATE TABLE spend_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('category', 'tag')),
  role TEXT NOT NULL DEFAULT 'spending' CHECK (role IN ('spending', 'income', 'excluded')),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX spend_tags_name ON spend_tags (lower(name));

-- Each import of a file, so it can be undone.
CREATE TABLE spend_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name TEXT NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  added INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  by_member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  at TEXT NOT NULL
);

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  payee TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
  account TEXT NOT NULL DEFAULT '',
  bank_category TEXT NOT NULL DEFAULT '',
  -- Same date, amount, direction, payee, description and position in the file: the same transaction.
  fingerprint TEXT NOT NULL UNIQUE,
  -- Who set the tags: 'none' (not yet), 'rule' (a learned payee rule), 'ai' (Workers AI),
  -- 'keywords' (the built-in keyword list), 'manual' (a person). Auto-tagging never overwrites 'manual'.
  tag_source TEXT NOT NULL DEFAULT 'none' CHECK (tag_source IN ('none', 'rule', 'ai', 'keywords', 'manual')),
  import_id INTEGER REFERENCES spend_imports(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX transactions_date ON transactions (date);
CREATE INDEX transactions_source ON transactions (tag_source);
CREATE INDEX transactions_import ON transactions (import_id);

CREATE TABLE transaction_tags (
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES spend_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (transaction_id, tag_id)
);
CREATE INDEX transaction_tags_tag ON transaction_tags (tag_id);

-- "Every GRAB* transaction is Transport": learned when someone retags and ticks "use for this payee".
-- pattern is a normalised payee; tag_ids is a comma list.
CREATE TABLE spend_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pattern TEXT NOT NULL UNIQUE,
  tag_ids TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- The column choices for a bank's file, keyed by its header row, so next month is one tap.
CREATE TABLE import_formats (
  signature TEXT PRIMARY KEY,
  mapping TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO spend_tags (name, kind, role, sort_order) VALUES
  ('Groceries', 'category', 'spending', 1),
  ('Dining out', 'category', 'spending', 2),
  ('Transport', 'category', 'spending', 3),
  ('Shopping', 'category', 'spending', 4),
  ('Utilities & bills', 'category', 'spending', 5),
  ('Housing', 'category', 'spending', 6),
  ('Health', 'category', 'spending', 7),
  ('Education', 'category', 'spending', 8),
  ('Kids', 'category', 'spending', 9),
  ('Entertainment', 'category', 'spending', 10),
  ('Subscriptions', 'category', 'spending', 11),
  ('Travel', 'category', 'spending', 12),
  ('Insurance', 'category', 'spending', 13),
  ('Personal care', 'category', 'spending', 14),
  ('Gifts & donations', 'category', 'spending', 15),
  ('Fees & charges', 'category', 'spending', 16),
  ('Other', 'category', 'spending', 17),
  ('Income', 'category', 'income', 18),
  ('Transfers', 'category', 'excluded', 19),
  ('Recurring', 'tag', 'spending', 101),
  ('Reimbursable', 'tag', 'spending', 102),
  ('One-off', 'tag', 'spending', 103);
