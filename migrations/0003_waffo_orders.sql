-- Waffo checkout orders and entitlements for Employee Schedule Maker.
CREATE TABLE IF NOT EXISTS esm_pay_orders (
  ref TEXT PRIMARY KEY,
  guest_hash TEXT NOT NULL,
  user_id TEXT,
  tier_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  session_id TEXT,
  order_id TEXT,
  event_key TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_esm_pay_orders_guest ON esm_pay_orders(guest_hash, status);
CREATE TABLE IF NOT EXISTS esm_entitlements (
  owner_key TEXT PRIMARY KEY,
  tier TEXT NOT NULL DEFAULT 'pro',
  plan_id TEXT NOT NULL,
  order_ref TEXT NOT NULL,
  waffo_order_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  updated_at INTEGER NOT NULL
);
