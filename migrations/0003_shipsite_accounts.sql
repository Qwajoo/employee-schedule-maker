-- Employee Schedule Maker: platform auth/relay + payment fulfillment schema.
-- shipsite_sessions gains the standard session columns the auth module and
-- the site's own fallback session routes read (migrations/0001 created the
-- table without token_hash/user_sub and with an epoch-millis expires_at).
ALTER TABLE shipsite_sessions ADD COLUMN token_hash TEXT;
ALTER TABLE shipsite_sessions ADD COLUMN user_sub TEXT;
ALTER TABLE shipsite_sessions ADD COLUMN user_name TEXT;
ALTER TABLE shipsite_sessions ADD COLUMN user_picture TEXT;
-- Shared event-id dedupe across the Stripe webhook and the platform relay.
CREATE TABLE IF NOT EXISTS shipsite_relay_events (
  id TEXT PRIMARY KEY,
  processed_at INTEGER NOT NULL
);
-- Payment entitlements, keyed by buyer subject (sub or email) and tier.
CREATE TABLE IF NOT EXISTS shipsite_entitlements (
  subject TEXT NOT NULL,
  tier TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  order_id TEXT NOT NULL,
  provider TEXT,
  subscription_id TEXT,
  current_period_end TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (subject, tier)
);
CREATE INDEX IF NOT EXISTS idx_entitlements_subject ON shipsite_entitlements(subject);
