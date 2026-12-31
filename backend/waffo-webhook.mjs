// Waffo webhook handler for POST /api/pay/webhook.
// Waffo signs every delivery with its own RSA key in X-Waffo-Signature
// (t=…,v1=…). Verification always runs on the exact raw request body via the
// official @waffo/pancake-ts verifyWebhook BEFORE the payload is parsed, any
// table is read/written, or any entitlement is granted.
// Refusals:
//   - missing / wrong / unverifiable signature -> HTTP 400 JSON (never 503)
//   - malformed verified JSON envelope         -> HTTP 400 JSON
// Unrelated verified notifications are acknowledged without side effects.

import { verifyWebhook } from "@waffo/pancake-ts";
import { json } from "./api.mjs";

const GRANTABLE_TIERS = new Set(["starter", "pro"]);

const tablesReady = new WeakMap();
function ensureTables(db) {
  let pending = tablesReady.get(db);
  if (!pending) {
    pending = (async () => {
      await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_orders (
          id TEXT PRIMARY KEY,
          session_id TEXT,
          provider TEXT,
          provider_order_id TEXT,
          tier TEXT,
          period TEXT,
          amount_usd REAL,
          currency TEXT DEFAULT 'USD',
          status TEXT NOT NULL DEFAULT 'pending',
          created_at INTEGER NOT NULL
        )`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_entitlements (
          subject TEXT NOT NULL,
          tier TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          order_id TEXT NOT NULL,
          provider TEXT,
          subscription_id TEXT,
          current_period_end TEXT,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (subject, tier)
        )`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS esm_waffo_events (
          dedupe_key TEXT PRIMARY KEY,
          event_type TEXT,
          processed_at INTEGER NOT NULL
        )`).run();
    })().catch((error) => { tablesReady.delete(db); throw error; });
    tablesReady.set(db, pending);
  }
  return pending;
}

function verifyOptionsFromEnv(env) {
  const single = typeof env?.WAFFO_WEBHOOK_PUBLIC_KEY === "string" ? env.WAFFO_WEBHOOK_PUBLIC_KEY.trim() : "";
  if (single) return { publicKey: single };
  const test = typeof env?.WAFFO_WEBHOOK_TEST_PUBLIC_KEY === "string" ? env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY.trim() : "";
  const prod = typeof env?.WAFFO_WEBHOOK_PROD_PUBLIC_KEY === "string" ? env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY.trim() : "";
  if (test || prod) return { publicKeys: { ...(test ? { test } : {}), ...(prod ? { prod } : {}) } };
  // Default: SDK's own test/prod public keys (also checks process.env overrides).
  return undefined;
}

async function findLocalOrder(db, d, metadata) {
  const candidates = [d.orderId, d.orderMerchantExternalId, metadata.order_id].filter((v) => typeof v === "string" && v);
  for (const id of candidates) {
    const row = await db.prepare(
      "SELECT * FROM shipsite_orders WHERE id = ? OR provider_order_id = ? OR session_id = ? LIMIT 1"
    ).bind(id, id, id).first();
    if (row) return row;
  }
  if (d.checkoutSessionId) {
    const row = await db.prepare(
      "SELECT * FROM shipsite_orders WHERE session_id = ? LIMIT 1"
    ).bind(d.checkoutSessionId).first();
    if (row) return row;
  }
  return null;
}

async function grantOrder(db, order, d, eventType) {
  const metadata = d.orderMetadata || d.metadata || {};
  const tier = order.tier || metadata.shipsite_tier_id || metadata.tier;
  if (!tier || !GRANTABLE_TIERS.has(tier)) return { refused: true };
  const subject = order.subject || order.user_sub || order.user_id ||
    d.merchantProvidedBuyerIdentity || metadata.shipsitesub || metadata.shipsite_user_sub || d.buyerEmail;
  if (!subject) return { refused: true };

  const alreadyPaid = order.status === "paid";
  if (!alreadyPaid) {
    const amountUsd = Number(d.chargedAmount ?? d.amount ?? d.total ?? order.amount_usd ?? 0);
    const currency = String(d.currency || order.currency || "USD").toUpperCase();
    const providerOrderId = d.orderId || order.provider_order_id || null;
    await db.prepare(
      "UPDATE shipsite_orders SET status = 'paid', provider_order_id = ?, amount_usd = ?, currency = ? WHERE id = ?"
    ).bind(providerOrderId, Number.isFinite(amountUsd) ? amountUsd : order.amount_usd, currency, order.id).run()
      .catch(() => db.prepare("UPDATE shipsite_orders SET status = 'paid' WHERE id = ?").bind(order.id).run());
  }

  const subscriptionId = d.subscriptionId || null;
  await db.prepare(`INSERT INTO shipsite_entitlements (subject, tier, status, order_id, provider, subscription_id, updated_at)
      VALUES (?, ?, 'active', ?, 'waffo', ?, ?)
      ON CONFLICT(subject, tier) DO UPDATE SET
        status = 'active',
        order_id = excluded.order_id,
        provider = excluded.provider,
        subscription_id = COALESCE(excluded.subscription_id, shipsite_entitlements.subscription_id),
        updated_at = excluded.updated_at`)
    .bind(String(subject), tier, order.id, subscriptionId, Date.now()).run();

  return { granted: order.id, duplicate: alreadyPaid };
}

export async function handleWaffoWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });

  const raw = await request.text();

  // 1. Verify the provider signature FIRST on the raw body. Never grant,
  // record a delivery, or acknowledge success when verification fails.
  const signature = request.headers.get("x-waffo-signature");
  if (!signature || !raw) return json({ error: "invalid_signature" }, 400);

  let event;
  try {
    event = verifyWebhook(raw, signature, verifyOptionsFromEnv(env));
  } catch {
    return json({ error: "invalid_signature" }, 400);
  }
  if (!event || typeof event !== "object") return json({ error: "invalid_signature" }, 400);

  // 2. Signature is valid. Inspect the envelope.
  const eventType = event.eventType || event.type || "";
  if (!eventType) return json({ error: "invalid_event" }, 400);
  const d = event.data && typeof event.data === "object" ? event.data : {};
  const metadata = d.orderMetadata || d.metadata || {};

  try {
    if (!env?.DB) return json({ error: "storage_unavailable" }, 503);
    await ensureTables(env.DB);

    // Store scope: only act on this site's own Waffo store when known.
    if (env.WAFFO_STORE_ID && event.storeId && event.storeId !== env.WAFFO_STORE_ID) {
      return json({ received: true, ignored: "store_mismatch" }, 200);
    }
    // Unrelated notifications are acknowledged without side effects.
    if (!["order.completed", "refund.succeeded", "subscription.canceled"].includes(eventType)) {
      return json({ received: true }, 200);
    }
    if (metadata.shipsite_project_id && env.SHIPSITE_PROJECT_ID && metadata.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) {
      return json({ received: true, ignored: "project_mismatch" }, 200);
    }

    if (eventType === "order.completed") {
      if (d.orderStatus && d.orderStatus !== "completed" && d.orderStatus !== "paid") {
        return json({ received: true, pending: true }, 200);
      }
      const order = await findLocalOrder(env.DB, d, metadata);
      if (!order) return json({ received: true }, 200);

      const paidAmount = Number(d.chargedAmount ?? d.amount ?? d.total);
      if (Number.isFinite(paidAmount) && order.amount_usd != null && Math.abs(paidAmount - Number(order.amount_usd)) > 0.01) {
        return json({ error: "amount_mismatch" }, 422);
      }
      if (d.currency && order.currency && String(d.currency).toUpperCase() !== String(order.currency).toUpperCase()) {
        return json({ error: "currency_mismatch" }, 422);
      }

      const dedupeKey = `${eventType}:${event.eventId || event.id || d.orderId || order.id}`;
      const seen = await env.DB.prepare("SELECT dedupe_key FROM esm_waffo_events WHERE dedupe_key = ?").bind(dedupeKey).first();
      if (seen || order.status === "paid") {
        await env.DB.prepare("INSERT OR IGNORE INTO esm_waffo_events (dedupe_key, event_type, processed_at) VALUES (?, ?, ?)")
          .bind(dedupeKey, eventType, Date.now()).run();
        return json({ received: true, duplicate: true }, 200);
      }

      const outcome = await grantOrder(env.DB, order, d, eventType);
      if (outcome.refused) return json({ error: "order_unmatched" }, 422);
      await env.DB.prepare("INSERT OR IGNORE INTO esm_waffo_events (dedupe_key, event_type, processed_at) VALUES (?, ?, ?)")
        .bind(dedupeKey, eventType, Date.now()).run();
      return json({ received: true, granted: outcome.granted }, 200);
    }

    if (eventType === "refund.succeeded") {
      const order = await findLocalOrder(env.DB, d, metadata);
      if (order && order.status !== "refunded") {
        await env.DB.prepare("UPDATE shipsite_orders SET status = 'refunded' WHERE id = ?").bind(order.id).run();
        await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE order_id = ?")
          .bind(Date.now(), order.id).run();
      }
      return json({ received: true }, 200);
    }

    // subscription.canceled
    if (d.subscriptionId) {
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'canceled', updated_at = ? WHERE subscription_id = ?")
        .bind(Date.now(), d.subscriptionId).run();
    }
    return json({ received: true }, 200);
  } catch (error) {
    console.error("waffo-webhook-error:", error);
    return json({ error: "fulfillment_failed" }, 500);
  }
}
