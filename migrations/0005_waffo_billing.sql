-- Waffo checkout persistence and idempotent entitlement grants.
CREATE TABLE IF NOT EXISTS waffo_grants (
  grant_key TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  tier TEXT NOT NULL,
  mode TEXT NOT NULL,
  store_id TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  currency TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS waffo_events (
  event_key TEXT PRIMARY KEY,
  event_type TEXT,
  order_id TEXT,
  created_at INTEGER NOT NULL
);
ALTER TABLE shipsite_orders ADD COLUMN merchant_ref TEXT;
ALTER TABLE shipsite_orders ADD COLUMN checkout_id TEXT;
ALTER TABLE shipsite_orders ADD COLUMN user_sub TEXT;
ALTER TABLE shipsite_orders ADD COLUMN user_email TEXT;
ALTER TABLE shipsite_orders ADD COLUMN buyer_token_hash TEXT;
ALTER TABLE shipsite_orders ADD COLUMN project_id TEXT;
ALTER TABLE shipsite_orders ADD COLUMN store_id TEXT;
ALTER TABLE shipsite_orders ADD COLUMN mode TEXT;
ALTER TABLE shipsite_orders ADD COLUMN product_id TEXT;
ALTER TABLE shipsite_orders ADD COLUMN amount_minor INTEGER;
ALTER TABLE shipsite_orders ADD COLUMN grant_key TEXT;
ALTER TABLE shipsite_orders ADD COLUMN granted_at INTEGER;
ALTER TABLE shipsite_orders ADD COLUMN updated_at INTEGER;
ALTER TABLE shipsite_entitlements ADD COLUMN user_sub TEXT;
ALTER TABLE shipsite_entitlements ADD COLUMN mode TEXT;
