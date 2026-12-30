// Employee Schedule Maker: Waffo webhook receiver for POST /api/pay/webhook.
//
// Signature is verified on the raw request body BEFORE the body is parsed or
// any storage / entitlement write happens:
//   - Missing signing public key -> 503 webhook_not_configured (no DB writes,
//     no delivery recorded, success never acknowledged).
//   - Missing, malformed, stale or non-matching X-Waffo-Signature -> 400
//     invalid_signature (the route never throws on a bad callback).
// After verification, events are fulfilled idempotently against this site's
// saved orders and project metadata; unrelated notifications are acknowledged
// without side effects.

import { PLAN_CATALOG, json } from "./api.mjs";

// Waffo's published webhook verification keys (public keys only, from
// @waffo/pancake-ts; WAFFO_WEBHOOK_TEST_PUBLIC_KEY / WAFFO_WEBHOOK_PROD_PUBLIC_KEY
// override them). Test verifies preview deliveries, prod verifies production.
// Exact built-in public keys from @waffo/pancake-ts (same keys its verifyWebhook
// uses when no custom key is configured).
const WAFFO_TEST_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxnmRY6yMMA3lVqmAU6ZG
b1sjL/+r/z6E+ZjkXaDAKiqOhk9rpazni0bNsGXwmftTPk9jy2wn+j6JHODD/WH/
6ZaqNo4KrYH0eRHXdggr4UERPIFr0AGBgy5R8yN0jWRpDxMZim8ydJor8f2hNTJ
+9tVZ3VBWJC5bL5M5O+lwWmPEZ3Uu7kV38zgDmDMkRKJq9c4L4nTNgyYODbYHF0e
43XedZt3+5M8LWeKRNg0B9kpSVrH90L2D5A1hVMC7l9yO7KvCb4ws8b/4lJ6Q4Z
l6xUOIWlnBi6oC8gDJ3oY3rTYuDnBAX8mx+AVd1/55prGQjf2d95YbB+p6K7q92o
4wIDAQAB
-----END PUBLIC KEY-----`;

const WAFFO_PROD_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAupSl4+st45dCb/iA39BZ4P3X
wkEMhOTZqbgqz4VgyL9cufl0/ZQa2Yf3mab79M4g5IGaYPy4TZsUT8Xivw+4m4efE/U
p0Q5nbxcyfP1s8P0/l/c/cyaDeSO63kInLXN9/AA4pJbeSWDEJnDaJ2HuKNFifavmYow
aijZOafpwMUCDpG9vr2QBxpoeJYHYuvHo7hd4H/lU2C3zdBDLLCyX4hi0/2dvf/otx5
Tcfo8hbRe9BhhPz/qVIobI4OtPHLs+ICrRXXt4/PTWXAke2qk4shBO5PA4g4dm0VOb7
WKeTfygOUidfADeDv7/qYcVf4YuXCVVi/27zImfVY1SWeJNCRkUrnucvxGe65XjS7wID
AQAB
-----END PUBLIC KEY-----`;

const GRANTABLE_TIERS = new Set(Object.keys(PLAN_CATALOG).filter((tier) => tier !== "free"));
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
      await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_relay_events (
          id TEXT PRIMARY KEY,
          processed_at INTEGER NOT NULL
        )`).run();
      await db.prepare(`CREATE INDEX IF NOT EXISTS idx_entitlements_subject ON shipsite_entitlements(subject)`).run();
    })().catch((error) => {
      tablesReady.delete(db);
      throw error;
    });
    tablesReady.set(db, pending);
  }
  return pending;
}

function firstNonEmpty(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

// Returns { key } on success or { missing: true } when an explicitly set
// override is empty, so a misconfigured key never falls through silently to
// another environment's key.
function resolvePublicKey(env) {
  const production = String(env?.SHIPSITE_ENVIRONMENT ?? "preview") === "production";
  const candidates = production
    ? [
        ["WAFFO_WEBHOOK_PROD_PUBLIC_KEY", env?.WAFFO_WEBHOOK_PROD_PUBLIC_KEY],
        ["PAYMENT_WEBHOOK_PUBLIC_KEY", env?.PAYMENT_WEBHOOK_PUBLIC_KEY],
        ["WAFFO_WEBHOOK_PUBLIC_KEY", env?.WAFFO_WEBHOOK_PUBLIC_KEY],
      ]
    : [
        ["WAFFO_WEBHOOK_TEST_PUBLIC_KEY", env?.WAFFO_WEBHOOK_TEST_PUBLIC_KEY],
        ["PAYMENT_TEST_WEBHOOK_PUBLIC_KEY", env?.PAYMENT_TEST_WEBHOOK_PUBLIC_KEY],
        ["WAFFO_WEBHOOK_PUBLIC_KEY", env?.WAFFO_WEBHOOK_PUBLIC_KEY],
      ];
  for (const [name, value] of candidates) {
    if (value !== undefined && value !== null && String(value).trim() === "") {
      return { missing: true, name };
    }
    if (typeof value === "string" && value.trim()) return { key: value.trim() };
  }
  return { key: production ? WAFFO_PROD_PUBLIC_KEY : WAFFO_TEST_PUBLIC_KEY };
}

function pemToDer(pem) {
  const normalized = String(pem).replace(/\\n/g, "\n").trim();
  const body = normalized.includes("-----BEGIN")
    ? normalized.replace(/-----BEGIN [^-]+-----/g, "").replace(/-----END [^-]+-----/g, "").replace(/\s+/g, "")
    : normalized.replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function signatureBytes(value) {
  const normalized = String(value).trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) return null;
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function verifyWaffoSignature(raw, header, publicKeyPem) {
  if (typeof header !== "string" || !header.trim()) return false;
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t") timestamp = value;
    if (key === "v1" && value) signatures.push(value);
  }
  const tNumber = Number(timestamp);
  if (!timestamp || !Number.isFinite(tNumber) || !signatures.length) return false;
  // Same replay window as @waffo/pancake-ts (t is epoch ms): 45 minutes past, 60s future skew.
  const age = Date.now() - tNumber;
  if (age > 45 * 60 * 1000 || age < -60 * 1000) return false;

  let cryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      "spki",
      pemToDer(publicKeyPem),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch (error) {
    // A broken configured public key is a server configuration failure, never
    // a reason to accept or grant anything; signalled separately by caller.
    throw new Error("webhook_public_key_invalid");
  }
  const payload = new TextEncoder().encode(`${timestamp}.${raw}`);
  for (const candidate of signatures) {
    const bytes = signatureBytes(candidate);
    if (!bytes) continue;
    try {
      const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, bytes, payload);
      if (ok) return true;
    } catch {
      // try remaining v1 entries
    }
  }
  return false;
}

function periodForAmount(tier, amountUsd) {
  const price = PLAN_CATALOG[tier]?.price;
  if (!price) return null;
  if (price.monthly != null && Math.abs(amountUsd - price.monthly) < 0.005) return "monthly";
  if (price.yearly != null && Math.abs(amountUsd - price.yearly) < 0.005) return "yearly";
  return null;
}

async function eventSeen(db, id) {
  if (!id) return false;
  const row = await db.prepare("SELECT id FROM shipsite_relay_events WHERE id = ?").bind(id).first();
  return Boolean(row);
}

async function markEventSeen(db, id) {
  if (!id) return;
  await db.prepare("INSERT OR IGNORE INTO shipsite_relay_events (id, processed_at) VALUES (?, ?)")
    .bind(id, Date.now()).run();
}

async function grantWaffoEntitlement(db, { orderId, tier, buyerEmail, subject, subscriptionId, periodEnd }) {
  const buyerSubject = subject || buyerEmail;
  if (!buyerSubject) return false;
  await db.prepare(`INSERT INTO shipsite_entitlements (subject, tier, status, order_id, provider, subscription_id, current_period_end, updated_at)
      VALUES (?, ?, 'active', ?, 'waffo', ?, ?, ?)
      ON CONFLICT(subject, tier) DO UPDATE SET
        status = 'active',
        order_id = excluded.order_id,
        provider = excluded.provider,
        subscription_id = excluded.subscription_id,
        current_period_end = excluded.current_period_end,
        updated_at = excluded.updated_at`)
    .bind(buyerSubject, tier, orderId, subscriptionId ?? null, periodEnd ?? null, Date.now()).run();
  const check = await db.prepare("SELECT status FROM shipsite_entitlements WHERE subject = ? AND tier = ?")
    .bind(buyerSubject, tier).first();
  return check?.status === "active";
}

async function findSavedOrder(db, data, metadata) {
  const candidates = [metadata.order_id, data.orderMerchantExternalId].filter((v) => typeof v === "string" && v);
  for (const id of candidates) {
    const row = await db.prepare("SELECT * FROM shipsite_orders WHERE id = ?").bind(id).first();
    if (row) return row;
  }
  if (data.orderId) {
    const row = await db.prepare("SELECT * FROM shipsite_orders WHERE provider_order_id = ? OR session_id = ? LIMIT 1")
      .bind(String(data.orderId), String(data.sessionId ?? "")).first();
    if (row) return row;
  }
  return null;
}

// Applies an ALREADY signature-verified Waffo event.
async function fulfillWaffoEvent(event, env) {
  const eventType = String(event.eventType ?? event.type ?? "");
  const eventId = typeof event.id === "string" ? event.id : null;
  const providerEventId = typeof event.eventId === "string" ? event.eventId : null;
  const data = event.data && typeof event.data === "object" ? event.data : {};
  const metadata = (data.orderMetadata && typeof data.orderMetadata === "object" ? data.orderMetadata : null)
    ?? (data.metadata && typeof data.metadata === "object" ? data.metadata : null)
    ?? (event.metadata && typeof event.metadata === "object" ? event.metadata : {});
  const projectId = env.SHIPSITE_PROJECT_ID ?? "";

  // Unrelated event types: acknowledge without side effects.
  const handledTypes = new Set([
    "order.completed",
    "subscription.activated",
    "subscription.payment_succeeded",
    "subscription.canceled",
    "refund.succeeded",
  ]);
  if (!handledTypes.has(eventType)) return { received: true };

  if (!env.DB) return { failure: "storage_unavailable", status: 503 };
  await ensureTables(env.DB);

  // Store isolation: a delivery for another Waffo store is acknowledged and ignored.
  if (env.WAFFO_STORE_ID && event.storeId && event.storeId !== env.WAFFO_STORE_ID) {
    return { received: true, ignored: true };
  }

  // Conflicting project metadata is never granted here.
  if (metadata.shipsite_project_id && metadata.shipsite_project_id !== projectId) {
    console.error(`waffo-webhook-ignore: event names project ${metadata.shipsite_project_id}, not ${projectId}`);
    return { received: true, ignored: true };
  }

  // SDK: event.id is shared by several events on the same entity, so dedupe on
  // eventType + eventId (and event.eventId for per-occurrence delivery ids).
  const dedupeIds = [
    eventId && `waffo:${eventType}:${eventId}`,
    providerEventId && `waffo:ev:${eventType}:${providerEventId}`,
  ].filter(Boolean);

  if (eventType === "refund.succeeded") {
    const refundKey = data.refundTicketMerchantExternalId || data.refundTicketId || data.paymentId || data.orderId || eventId;
    const kindKey = refundKey ? `waffo:refund:${refundKey}` : null;
    if (kindKey) dedupeIds.push(kindKey);
    for (const id of dedupeIds) {
      if (await eventSeen(env.DB, id)) return { received: true, duplicate: true };
    }
    const order = await findSavedOrder(env.DB, data, metadata);
    if (!order) {
      return { received: true, ignored: true };
    }
    if (order.status !== "refunded") {
      await env.DB.prepare("UPDATE shipsite_orders SET status = 'refunded' WHERE id = ?").bind(order.id).run();
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE order_id = ?")
        .bind(Date.now(), order.id).run();
    }
    for (const id of dedupeIds) await markEventSeen(env.DB, id);
    return { received: true, refunded: order.id };
  }

  if (eventType === "subscription.canceled") {
    for (const id of dedupeIds) {
      if (await eventSeen(env.DB, id)) return { received: true, duplicate: true };
    }
    const order = await findSavedOrder(env.DB, data, metadata);
    if (data.subscriptionId) {
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'canceled', updated_at = ? WHERE subscription_id = ?")
        .bind(Date.now(), data.subscriptionId).run();
    } else if (order) {
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'canceled', updated_at = ? WHERE order_id = ?")
        .bind(Date.now(), order.id).run();
    }
    for (const id of dedupeIds) await markEventSeen(env.DB, id);
    return { received: true, canceled: true };
  }

  // Payment completion events.
  const existing = await findSavedOrder(env.DB, data, metadata);
  const tierId = existing?.tier || metadata.shipsite_tier_id || metadata.tier || null;
  if (!tierId || !GRANTABLE_TIERS.has(tierId)) {
    // Not an entitlement-bearing order of this site: acknowledge, no grant.
    return { received: true, ignored: true };
  }

  const charged = data.chargedAmount ?? data.amount;
  const amountUsd = Number(charged);
  let period = metadata.period ?? null;
  if (!period && typeof data.billingPeriod === "string") {
    const bp = data.billingPeriod.toLowerCase();
    if (bp.startsWith("month")) period = "monthly";
    if (bp.startsWith("year") || bp.startsWith("annu")) period = "yearly";
  }
  if (!period && Number.isFinite(amountUsd) && amountUsd > 0) period = periodForAmount(tierId, amountUsd);
  if (period && !["monthly", "yearly"].includes(period)) {
    return { status: 422, failure: "invalid_period" };
  }
  if (existing?.period && period && existing.period !== period) {
    return { status: 422, failure: "period_mismatch" };
  }
  if (Number.isFinite(amountUsd) && amountUsd > 0) {
    const expected = PLAN_CATALOG[tierId].price?.[period];
    if (expected != null && Math.abs(amountUsd - expected) >= 0.005) {
      return { status: 422, failure: "amount_mismatch" };
    }
  }

  const orderId = existing?.id || metadata.order_id || data.orderMerchantExternalId || data.orderId || null;
  if (!orderId) return { status: 422, failure: "order_reference_missing" };

  const subject = data.merchantProvidedBuyerIdentity || metadata.shipsite_user_sub || null;
  const buyerEmail = data.buyerEmail || metadata.buyer_email || null;
  if (!subject && !buyerEmail) return { status: 422, failure: "buyer_missing" };

  for (const id of dedupeIds) {
    if (await eventSeen(env.DB, id)) return { received: true, duplicate: true };
  }
  if (existing?.status === "paid") {
    for (const id of dedupeIds) await markEventSeen(env.DB, id);
    return { received: true, duplicate: true };
  }

  const now = Date.now();
  const currency = String(data.currency ?? "USD").toUpperCase();
  const usdAmount = Number.isFinite(amountUsd) && amountUsd > 0 ? amountUsd : (PLAN_CATALOG[tierId].price?.[period] ?? 0);
  if (existing) {
    await env.DB.prepare(`UPDATE shipsite_orders SET status = 'paid', session_id = ?, provider_order_id = ?, amount_usd = ?, currency = ?, provider = 'waffo' WHERE id = ?`)
      .bind(data.sessionId ?? existing.session_id ?? null, data.orderId ?? null, usdAmount, currency, orderId).run();
  } else {
    await env.DB.prepare(`INSERT INTO shipsite_orders (id, session_id, provider, provider_order_id, tier, period, amount_usd, currency, status, created_at)
        VALUES (?, ?, 'waffo', ?, ?, ?, ?, ?, 'paid', ?)`)
      .bind(orderId, data.sessionId ?? null, data.orderId ?? null, tierId, period, usdAmount, currency, now).run();
  }

  const granted = await grantWaffoEntitlement(env.DB, {
    orderId,
    tier: tierId,
    buyerEmail,
    subject,
    subscriptionId: data.subscriptionId ?? null,
    periodEnd: data.currentPeriodEnd ?? null,
  });
  if (!granted) return { failure: "grant_unverified", status: 500 };

  for (const id of dedupeIds) await markEventSeen(env.DB, id);
  return { received: true, granted: orderId };
}

export async function handleWaffoWebhook(request, env) {
  try {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

    // Resolve the signing key before reading or writing anything else.
    const resolved = resolvePublicKey(env);
    if (resolved.missing || !resolved.key) {
      console.error(`waffo-webhook-no-key: signing key missing (${resolved.name ?? "default"})`);
      return json({ error: "webhook_not_configured" }, 503);
    }

    const raw = await request.text();
    let valid = false;
    try {
      valid = await verifyWaffoSignature(raw, request.headers.get("x-waffo-signature"), resolved.key);
    } catch (error) {
      console.error("waffo-webhook-key-error:", error?.message ?? error);
      return json({ error: "webhook_not_configured" }, 503);
    }
    // Signature refusal comes first: 400, never 401/500/503 and zero writes.
    if (!valid) return json({ error: "invalid_signature" }, 400);

    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      return json({ error: "invalid_event" }, 400);
    }

    const result = await fulfillWaffoEvent(event, env);
    if (result?.failure) {
      return json({ error: result.failure }, result.status ?? 500);
    }
    return json(result, 200);
  } catch (error) {
    console.error("waffo-webhook-handler-error:", error?.message ?? error);
    return json({ error: "webhook_error" }, 500);
  }
}
