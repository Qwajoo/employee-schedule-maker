CREATE TABLE IF NOT EXISTS shipsite_plans (
  client_ref TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end TEXT,
  updated_at TEXT NOT NULL
);
