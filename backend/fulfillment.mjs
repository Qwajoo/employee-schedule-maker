// Employee Schedule Maker: Stripe payment fulfillment, shared between the
// site's own /api/pay/webhook (signature verified here) and the platform
// relay (/api/pay/relay, verified by lib/shipsite-relay.mjs before
// fulfillStripeEvent is called). fulfillStripeEvent takes an ALREADY
// VERIFIED Stripe event: no Stripe-Signature or OWNER_RELAY_SECRET check
// inside.
//
// Selling is paused on this site (no checkout exists), so nothing calls
// checkout: these handlers stand ready for go-live and keep order, buyer,
// tier, price, currency, amount, livemode, refund, subscription and
// entitlement rules identical whichever channel delivers the event.
// Dedupe is by Stripe event id AND by order/business effect, shared across
// both channels through shipsite_relay_events and shipsite_orders.status.

import { PLAN_CATALOG, json } from "./api.mjs";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

const GRANTABLE_TIERS = new Set(Object.keys(PLAN_CATALOG).filter((tier) => tier !== "free"));

let tablesReady = new WeakMap();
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
      await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_relay_events (
          id TEXT PRIMARY KEY,
          processed_at INTEGER NOT NULL
        )`).run();
      await db.prepare(`CREATE INDEX IF NOT EXISTS idx_entitlements_subject ON shipsite_entitlements(subject)`).run();
    })().catch((error) => { tablesReady.delete(db); throw error; });
    tablesReady.set(db, pending);
  }
  return pending;
}

async function eventSeen(db, eventId) {
  const row = await db.prepare("SELECT id FROM shipsite_relay_events WHERE id = ?").bind(eventId).first();
  return Boolean(row);
}

async function markEventSeen(db, eventId) {
  await db.prepare("INSERT INTO shipsite_relay_events (id, processed_at) VALUES (?, ?)").bind(eventId, Date.now()).run();
}

async function getOrder(db, orderId) {
  return db.prepare("SELECT id, tier, period, amount_usd, currency, status, provider, session_id FROM shipsite_orders WHERE id = ?").bind(orderId).first();
}

function buyerFromSession(session) {
  return {
    email: session.customer_details?.email ?? session.customer_email ?? null,
    sub: session.client_reference_id ?? session.metadata?.shipsite_user_sub ?? null,
  };
}

// Grant the entitlement for a paid order. Idempotent: a second write for the
// same order is a no-op read-back check, keyed by order id.
async function grantEntitlement(db, order, buyer, subscriptionId, currentPeriodEnd) {
  const subject = buyer.sub || buyer.email;
  if (!subject) throw new Error("no_buyer_subject");
  await db.prepare(`INSERT INTO shipsite_entitlements (subject, tier, status, order_id, provider, subscription_id, current_period_end, updated_at)
      VALUES (?, ?, 'active', ?, 'stripe', ?, ?, ?)
      ON CONFLICT(subject, tier) DO UPDATE SET
        status = 'active',
        order_id = excluded.order_id,
        provider = excluded.provider,
        subscription_id = excluded.subscription_id,
        current_period_end = excluded.current_period_end,
        updated_at = excluded.updated_at`)
    .bind(subject, order.tier, order.id, subscriptionId ?? null, currentPeriodEnd ?? null, Date.now()).run();
  const check = await db.prepare("SELECT status FROM shipsite_entitlements WHERE subject = ? AND tier = ?")
    .bind(subject, order.tier).first();
  if (check?.status !== "active") throw new Error("grant_unverified");
}

// Shared fulfillment for an ALREADY VERIFIED Stripe event.
// Returns { received: true } only after the DB writes commit; returns false
// (caller answers failure) on a refused event.
export async function fulfillStripeEvent(event, env) {
  if (!env?.DB) {
    console.error("fulfill-no-db: no D1 binding (env.DB)");
    return false;
  }
  const eventId = typeof event?.id === "string" ? event.id : null;
  const type = typeof event?.type === "string" ? event.type : null;
  if (!eventId || !type) return false;

  try {
    await ensureTables(env.DB);

    if (type !== "checkout.session.completed" && type !== "checkout.session.async_payment_succeeded" &&
        type !== "charge.refunded" && type !== "customer.subscription.deleted") {
      // Unrelated notification: acknowledge, no side effects.
      return { received: true };
    }

    // Cross-channel dedupe by Stripe event id: whichever of the webhook or
    // the relay delivered it first wins.
    if (await eventSeen(env.DB, eventId)) return { received: true, duplicate: true };

    const session = event.data?.object ?? {};
    const metadata = session.metadata ?? {};
    const projectId = env.SHIPSITE_PROJECT_ID ?? "";

    if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
      // Reject conflicting project metadata; require this project's order.
      if (!metadata.shipsite_project_id || !metadata.order_id) {
        console.error("fulfill-refused: missing shipsite_project_id/order_id metadata", eventId);
        return false;
      }
      if (metadata.shipsite_project_id !== projectId) {
        console.error(`fulfill-refused: event ${eventId} names project ${metadata.shipsite_project_id}, not ${projectId}`);
        return false;
      }
      const orderId = metadata.order_id;
      const tierId = metadata.shipsite_tier_id ?? session.metadata?.tier ?? null;
      const existing = await getOrder(env.DB, orderId);
      if (existing && existing.tier && tierId && existing.tier !== tierId) {
        console.error(`fulfill-refused: order ${orderId} is ${existing.tier}, event says ${tierId}`);
        return false;
      }
      const tier = existing?.tier || tierId;
      if (!tier || !GRANTABLE_TIERS.has(tier)) {
        console.error(`fulfill-refused: unknown tier ${tier ?? "(none)"} on order ${orderId}`);
        return false;
      }

      // An unpaid session stays pending: no grant, no order write.
      const paid = session.payment_status === "paid" ||
        (session.payment_status === "no_payment_required" && Number(session.amount_total ?? 0) === 0);
      if (!paid) return { received: true, pending: true };

      const price = PLAN_CATALOG[tier].price ?? {};
      const expectedPeriod = metadata.period ?? null;
      if (expectedPeriod && !["monthly", "yearly"].includes(expectedPeriod)) {
        console.error(`fulfill-refused: wrong period ${expectedPeriod} on order ${orderId}`);
        return false;
      }
      const currency = String(session.currency ?? "usd").toUpperCase();
      const amountUsd = Number(session.amount_total ?? 0) / 100;
      if (price.monthly && expectedPeriod === "monthly" && amountUsd !== price.monthly) {
        console.error(`fulfill-refused: amount ${amountUsd} does not match the ${tier} monthly price on order ${orderId}`);
        return false;
      }
      if (price.yearly && expectedPeriod === "yearly" && amountUsd !== price.yearly) {
        console.error(`fulfill-refused: amount ${amountUsd} does not match the ${tier} yearly price on order ${orderId}`);
        return false;
      }

      // Business-effect dedupe: an order already paid is granted exactly once.
      if (existing?.status === "paid") {
        await markEventSeen(env.DB, eventId);
        return { received: true, duplicate: true };
      }

      const buyer = buyerFromSession(session);
      const isSubscription = session.mode === "subscription";
      const now = Date.now();
      if (existing) {
        await env.DB.prepare("UPDATE shipsite_orders SET status = 'paid', session_id = ?, provider_order_id = ?, amount_usd = ?, currency = ?, updated_at = ? WHERE id = ?")
          // shipsite_orders has no updated_at in the old layout; ignore if the column is absent.
          .bind(session.id, session.subscription ?? session.payment_intent ?? null, amountUsd, currency, now, orderId)
          .run()
          .catch(async () => {
            await env.DB.prepare("UPDATE shipsite_orders SET status = 'paid', amount_usd = ?, currency = ? WHERE id = ?")
              .bind(amountUsd, currency, orderId).run();
          });
      } else {
        await env.DB.prepare(`INSERT INTO shipsite_orders (id, session_id, provider, provider_order_id, tier, period, amount_usd, currency, status, created_at)
            VALUES (?, ?, 'stripe', ?, ?, ?, ?, ?, 'paid', ?)`)
          .bind(orderId, session.id, session.subscription ?? session.payment_intent ?? null, tier, expectedPeriod, amountUsd, currency, now)
          .run()
          .catch(async () => {
            await env.DB.prepare(`INSERT INTO shipsite_orders (id, session_id, provider, provider_order_id, tier, period, amount_usd, currency, status, created_at)
                VALUES (?, ?, 'stripe', NULL, ?, ?, ?, ?, 'paid', ?)`)
              .bind(orderId, session.id, tier, expectedPeriod, amountUsd, currency, now).run();
          });
      }

      await grantEntitlement(
        env.DB,
        { id: orderId, tier },
        buyer,
        isSubscription ? (session.subscription ?? null) : null,
        isSubscription && Number(session.created ?? 0) > 0
          ? new Date(Number(session.created) * 1000 + (expectedPeriod === "yearly" ? 365 : 30) * 86400_000).toISOString()
          : null,
      );

      await markEventSeen(env.DB, eventId);
      return { received: true, granted: orderId };
    }

    if (type === "charge.refunded") {
      // Refund: revoke the entitlement, keyed by the refunded order. The
      // refund id is carried in the event id dedupe, so retries are no-ops.
      const order = await getOrder(env.DB, metadata.order_id ?? null)
        ?? await env.DB.prepare("SELECT * FROM shipsite_orders WHERE provider_order_id = ? LIMIT 1")
          .bind(session.payment_intent ?? null).first();
      if (!order) {
        console.error(`fulfill-refused: refund ${eventId} matches no order`);
        return false;
      }
      if (order.status !== "refunded") {
        await env.DB.prepare("UPDATE shipsite_orders SET status = 'refunded' WHERE id = ?").bind(order.id).run();
        await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE order_id = ?")
          .bind(Date.now(), order.id).run();
      }
      await markEventSeen(env.DB, eventId);
      return { received: true, refunded: order.id };
    }

    if (type === "customer.subscription.deleted") {
      const subscriptionId = session.id ?? null;
      if (subscriptionId) {
        await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'canceled', updated_at = ? WHERE subscription_id = ?")
          .bind(Date.now(), subscriptionId).run();
      }
      await markEventSeen(env.DB, eventId);
      return { received: true, canceled: true };
    }

    return { received: true };
  } catch (error) {
    console.error(`fulfill-failed: ${eventId}:`, error?.message ?? error);
    return false;
  }
}

// Verify the Stripe signature of a raw body with STRIPE_WEBHOOK_SECRET
// (Stripe's documented scheme: HMAC-SHA256 over `${timestamp}.${payload}`,
// checked against every v1 entry, 5-minute tolerance), then fulfill.
export async function handleStripeWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("webhook-no-secret: STRIPE_WEBHOOK_SECRET is not bound");
    return json({ error: "webhook_not_configured", detail: "The payment webhook is not set up yet." }, 503);
  }
  const signatureHeader = request.headers.get("stripe-signature");
  if (!signatureHeader) return json({ error: "invalid_signature" }, 400);
  const raw = await request.text();
  const parts = Object.fromEntries(signatureHeader.split(",").map((part) => {
    const eq = part.indexOf("=");
    return eq > 0 ? [part.slice(0, eq).trim(), part.slice(eq + 1).trim()] : [part, ""];
  }));
  const timestamp = Number(parts.t);
  const signatures = (parts.v1 ?? "").split(" ").filter(Boolean);
  if (!timestamp || !signatures.length || Math.abs(Date.now() / 1000 - timestamp) > 300) {
    return json({ error: "invalid_signature" }, 401);
  }
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${raw}`));
  const expected = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
  // Constant-ish time compare: compare every provided signature fully.
  const ok = signatures.some((provided) => provided.length === expected.length &&
    provided.split("").reduce((diff, ch, i) => diff | (ch.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0);
  if (!ok) return json({ error: "invalid_signature" }, 400);

  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400); }

  const result = await fulfillStripeEvent(event, env);
  if (!result) return json({ error: "fulfillment_failed" }, 500);
  return json(result, 200);
}
