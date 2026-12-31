-- Waffo checkout bindings for shipsite_orders.
-- Adds the merchant reference (our unique reference sent as orderMerchantExternalId),
-- the provider checkout session id, the store, environment mode and project binding,
-- plus lookup indexes used by the webhook and the return handler.
ALTER TABLE shipsite_orders ADD COLUMN merchant_reference TEXT;
ALTER TABLE shipsite_orders ADD COLUMN provider_session_id TEXT;
ALTER TABLE shipsite_orders ADD COLUMN store_id TEXT;
ALTER TABLE shipsite_orders ADD COLUMN mode TEXT;
ALTER TABLE shipsite_orders ADD COLUMN project_id TEXT;
ALTER TABLE shipsite_orders ADD COLUMN provider TEXT DEFAULT 'waffo';
ALTER TABLE shipsite_orders ADD COLUMN provider_order_id TEXT;
ALTER TABLE shipsite_orders ADD COLUMN buyer_subject TEXT;
CREATE INDEX IF NOT EXISTS idx_shipsite_orders_merchant_reference
  ON shipsite_orders (merchant_reference);
CREATE INDEX IF NOT EXISTS idx_shipsite_orders_provider_order
  ON shipsite_orders (provider, provider_order_id);
CREATE INDEX IF NOT EXISTS idx_shipsite_orders_session
  ON shipsite_orders (session_id);
