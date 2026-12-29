-- Shared Stripe fulfillment dedupe (backend/fulfill.mjs): one row per
-- processed provider event id, across both the direct webhook
-- (/api/pay/webhook) and the platform relay (/api/pay/relay, verified by
-- handleShipsiteRelay). INSERT OR IGNORE keyed by event_id makes a replayed
-- or duplicated delivery a no-op.
CREATE TABLE IF NOT EXISTS shipsite_fulfillment_events (
  event_id TEXT PRIMARY KEY,
  order_id TEXT,
  kind TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fulfillment_order ON shipsite_fulfillment_events(order_id);
