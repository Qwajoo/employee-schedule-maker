// Employee Schedule Maker: real Waffo payment handlers.
// Every /api/pay route (webhook, status, plan, checkout, return, portal) is
// served from here, backed by backend/waffo.mjs and the D1 order/entitlement
// tables from migrations 0001 + 0005.
//
// Buyer identity: an opaque guest identity kept in an HttpOnly/Secure/
// SameSite=Lax cookie (`esm_buyer`). It is the Waffo buyerIdentity, the order
// row's subject AND the entitlement subject, so the buyer session survives the
// hosted-checkout round trip (and later portal visits) with no sign-in.
//
// Order integrity: every checkout persists the order (unique merchant
// reference, store, mode, project, tier, period, approved amount, currency)
// BEFORE the buyer is redirected, and binds the provider session id to that
// reference before the redirect URL is returned. On return and webhook the
// provider order is joined back to that exact row — by merchant reference, or
// by the provider order id we recorded. Fulfillment grants the entitlement
// through ONE shared atomic idempotent write keyed by store, mode and order.
// Pending, refunded, mismatched or unverifiable orders stay ungranted.
import { PLAN_CATALOG, json, recordServerEvent } from "./api.mjs";
import {
  resolveWaffo,
  productForTier,
  createWaffoClient,
  verifyWaffoWebhook,
  generateMerchantReference,
} from "./waffo.mjs";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const BUYER_COOKIE = "esm_buyer";
const GRANTABLE_TIERS = new Set(["pro", "pro-annual"]);

function httpResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  });
}

function redirect(location, extraHeaders = {}) {
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store", ...extraHeaders } });
}

function buyerFromCookie(request) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.match(/(?:^|;\s*)esm_buyer=([A-Za-z0-9_-]{1,128})/);
  return match ? match[1] : null;
}

function newBuyerIdentity() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return "g_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function buyerCookie(value) {
  return `${BUYER_COOKIE}=${value}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`;
}

async function digestOrderId(orderId) {
  const mac = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(orderId));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

function tierPrice(tier) {
  const price = PLAN_CATALOG.pro?.price ?? {};
  if (tier === "pro") return { period: "monthly", amount: price.monthly };
  if (tier === "pro-annual") return { period: "yearly", amount: price.yearly };
  return null;
}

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
      // Idempotent upgrade for databases created before migrations/0005:
      // the CREATE TABLE IF NOT EXISTS above leaves an older shipsite_orders
      // without the checkout columns, and the INSERT below would throw
      // "no such column" as an uncaught Error 1101. Adding an existing
      // column throws "duplicate column name" — that is success here.
      for (const column of [
        "merchant_reference TEXT",
        "provider_session_id TEXT",
        "store_id TEXT",
        "mode TEXT",
        "project_id TEXT",
        "buyer_subject TEXT",
      ]) {
        try {
          await db.prepare(`ALTER TABLE shipsite_orders ADD COLUMN ${column}`).run();
        } catch {
          // Column already exists.
        }
      }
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

async function eventSeen(db, key) {
  const row = await db.prepare("SELECT id FROM shipsite_relay_events WHERE id = ?").bind(key).first();
  return Boolean(row);
}

async function markEventSeen(db, key) {
  // Concurrent duplicate deliveries race on the PRIMARY KEY; INSERT OR IGNORE
  // lets the loser treat the row as seen instead of throwing.
  await db.prepare("INSERT OR IGNORE INTO shipsite_relay_events (id, processed_at) VALUES (?, ?)").bind(key, Date.now()).run();
}

async function entitlementsFor(db, subject) {
  try {
    const rows = await db.prepare(
      "SELECT tier, status, subscription_id AS subscriptionId, current_period_end AS currentPeriodEnd FROM shipsite_entitlements WHERE subject = ? AND status = 'active'"
    ).bind(subject).all();
    return Array.isArray(rows?.results) ? rows.results : [];
  } catch {
    return [];
  }
}

// ONE shared atomic idempotent grant, keyed by store, mode and order. Both the
// signed webhook and the return handler come through here: the guarded UPDATE
// flips the order pending -> paid exactly once, then the entitlement upsert +
// read-back proves the write. Returns false when the order was not grantable
// (already refunded, refused, or the write could not be verified).
async function grantWaffoEntitlement(db, order, { providerOrderId, periodEnd } = {}) {
  if (order.status === "refunded") return false;
  try {
    const update = await db.prepare(
      `UPDATE shipsite_orders SET status = 'paid', provider_order_id = COALESCE(provider_order_id, ?)
       WHERE id = ? AND status = 'pending' AND store_id = ? AND mode = ? AND project_id = ?`
    ).bind(providerOrderId ?? null, order.id, order.store_id, order.mode, order.project_id).run();
    if ((update?.meta?.changes ?? 0) === 0) {
      const row = await db.prepare("SELECT status FROM shipsite_orders WHERE id = ?").bind(order.id).first();
      return row?.status === "paid";
    }
    const fallbackEnd = order.period === "yearly"
      ? new Date(Date.now() + 365 * 86400_000).toISOString()
      : new Date(Date.now() + 30 * 86400_000).toISOString();
    await db.prepare(
      `INSERT INTO shipsite_entitlements (subject, tier, status, order_id, provider, subscription_id, current_period_end, updated_at)
       VALUES (?, ?, 'active', ?, 'waffo', ?, ?, ?)
       ON CONFLICT(subject, tier) DO UPDATE SET
         status = 'active',
         order_id = excluded.order_id,
         provider = excluded.provider,
         subscription_id = excluded.subscription_id,
         current_period_end = excluded.current_period_end,
         updated_at = excluded.updated_at`
    ).bind(order.buyer_subject, order.tier, order.id, providerOrderId ?? null, periodEnd ?? fallbackEnd, Date.now()).run();
    const check = await db.prepare("SELECT status FROM shipsite_entitlements WHERE subject = ? AND tier = ?")
      .bind(order.buyer_subject, order.tier).first();
    return check?.status === "active";
  } catch (error) {
    console.error("waffo-grant-failed:", order.id, error?.message ?? error);
    return false;
  }
}

// First caller wins; INSERT OR IGNORE's changes tell them apart.
async function markOrderPurchaseSeen(db, key) {
  try {
    const r = await db.prepare(
      "INSERT OR IGNORE INTO shipsite_relay_events (id, processed_at) VALUES (?, ?)"
    ).bind(key, Date.now()).run();
    return (r?.meta?.changes ?? 0) === 1;
  } catch {
    return true; // dedupe storage hiccup: record rather than silently drop
  }
}

async function recordPurchase(env, order) {
  try {
    await recordServerEvent(env, "purchase", {
      provider: "waffo",
      order_id: await digestOrderId(order.id),
      tier: order.tier,
      amount_usd: order.amount_usd,
    });
  } catch (error) {
    console.error("purchase-event-failed:", error?.message ?? error);
  }
}

// GET /api/pay/status — provider binding truth, computed from resolveWaffo(env).
// When the Waffo keys and both product ids are bound, selling=true and both
// paid tiers are available.
export async function handleWaffoStatus(request, env) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  const waffo = resolveWaffo(env);
  const selling = waffo.keysBound && Boolean(waffo.products.pro && waffo.products["pro-annual"]);
  const buyer = buyerFromCookie(request);
  const entitlements = buyer && env.DB ? await entitlementsFor(env.DB, buyer) : [];
  const price = PLAN_CATALOG.pro?.price ?? {};
  return json({
    provider: "waffo",
    keysBound: waffo.keysBound,
    mode: waffo.mode,
    project: waffo.project,
    store: waffo.storeId,
    selling,
    products: { pro: waffo.products.pro || null, "pro-annual": waffo.products["pro-annual"] || null },
    tiers: {
      free: PLAN_CATALOG.free,
      pro: { ...PLAN_CATALOG.pro, available: selling && Boolean(waffo.products.pro) },
      "pro-annual": {
        tier: "pro-annual",
        price: { yearly: price.yearly ?? null, currency: "USD" },
        available: selling && Boolean(waffo.products["pro-annual"]),
      },
    },
    entitlements,
  });
}

// GET /api/pay/plan — the pricing page's plan feed: selling state, tier
// availability and this buyer's real entitlements, all computed live.
export async function handleWaffoPlan(request, env) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  const waffo = resolveWaffo(env);
  const selling = waffo.keysBound && Boolean(waffo.products.pro && waffo.products["pro-annual"]);
  const buyer = buyerFromCookie(request);
  const entitlements = buyer && env.DB ? await entitlementsFor(env.DB, buyer) : [];
  const price = PLAN_CATALOG.pro?.price ?? {};

  const planLimits = (entry) => ({
    maxStaff: entry?.maxStaff ?? null,
    maxWeeks: entry?.maxWeeks ?? null,
    watermark: Boolean(entry?.watermark),
    exports: Array.isArray(entry?.exports) ? entry.exports : [],
  });
  const plans = {
    free: { tier: "free", price: { monthly: 0, currency: "USD" }, limits: planLimits(PLAN_CATALOG.free) },
    pro: { tier: "pro", price: { monthly: price.monthly ?? null, currency: "USD" }, limits: planLimits(PLAN_CATALOG.pro) },
    "pro-annual": { tier: "pro-annual", price: { yearly: price.yearly ?? null, currency: "USD" }, limits: planLimits(PLAN_CATALOG.pro) },
  };

  // ?session_id=<provider checkout session id>: was that purchase ever
  // granted, and what became of it (the return page's poll)?
  const sessionId = new URL(request.url).searchParams.get("session_id");
  if (sessionId && env.DB) {
    const order = await env.DB.prepare(
      "SELECT id, tier, status FROM shipsite_orders WHERE session_id = ? ORDER BY created_at DESC LIMIT 1"
    ).bind(sessionId).first().catch(() => null);
    const granted = Boolean(order) && order.status !== "pending";
    return json({
      status: order?.status ?? "pending",
      plan: granted ? order.tier : null,
      paid: granted,
    });
  }

  const active = entitlements.find((e) => e.tier && e.tier !== "free");
  const paid = Boolean(active);
  const plan = active?.tier ?? null;
  const limits = (paid && plans[plan]?.limits) || planLimits(PLAN_CATALOG.free);
  return json({
    paid,
    plan,
    limits,
    used: {},
    plans,
    selling,
    provider: "waffo",
    offers: [],
    notice: selling ? null : "Pro checkout is in preparation; no charge occurs before it opens.",
    tiers: {
      free: PLAN_CATALOG.free,
      pro: { ...PLAN_CATALOG.pro, available: selling && Boolean(waffo.products.pro) },
      "pro-annual": {
        tier: "pro-annual",
        price: { yearly: price.yearly ?? null, currency: "USD" },
        available: selling && Boolean(waffo.products["pro-annual"]),
      },
    },
    entitlements,
  });
}

// POST /api/pay/checkout — start a real Waffo hosted checkout. Persists the
// opaque order bound to this buyer, project, store, tier, period, approved
// amount and currency, binds the returned session to the persisted merchant
// reference, THEN returns the redirect URL.
export async function handleWaffoCheckout(request, env) {
  // GET ?plan=<tier id> is the pricing page's real anchor flow: the browser
  // navigates and this Worker redirects it straight on to Waffo's hosted
  // checkout (no sign-in needed). POST JSON stays for API callers.
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  }
  const url = new URL(request.url);
  const isGet = request.method === "GET";
  const browser = (request.headers.get("accept") ?? "").includes("text/html");
  // Every browser-facing failure goes back to the pricing page with a status,
  // never raw JSON.
  const backToPricing = (status) => redirect(`${url.origin}/pricing/?checkout=${status}`);
  const waffo = resolveWaffo(env);
  if (!waffo.keysBound) {
    return browser ? backToPricing("unavailable")
      : json({ error: "payment_not_connected", detail: "Checkout is not connected yet." }, 503);
  }
  let body = null;
  let tier = "";
  if (isGet) {
    tier = String(url.searchParams.get("plan") ?? "").trim();
  } else {
    try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
    tier = String(body?.tier ?? "");
  }
  const price = tierPrice(tier);
  if (!price || !GRANTABLE_TIERS.has(tier)) {
    return browser ? backToPricing("unknown_plan") : json({ error: "unknown_plan", tier }, 400);
  }
  const requestedPeriod = typeof body?.period === "string" ? body.period.trim().toLowerCase() : "";
  if (requestedPeriod && requestedPeriod !== price.period) {
    return json({ error: "wrong_interval", detail: `This plan bills ${price.period}.`, tier }, 400);
  }
  // Checkout requires no sign-in: a fresh browser (no buyer cookie yet) gets
  // an opaque buyer session minted here and set on the eventual
  // redirect/JSON response, so it flows straight on to Waffo's hosted
  // checkout bound to the same buyer.
  let buyer = buyerFromCookie(request);
  const freshBuyer = !buyer;
  if (freshBuyer) buyer = newBuyerIdentity();

  const { productId } = productForTier(waffo, tier);
  if (!productId) return browser ? backToPricing("unavailable") : json({ error: "product_not_configured", tier }, 503);
  if (!env.DB) return browser ? backToPricing("unavailable") : json({ error: "storage_unavailable" }, 503);
  try {
    await ensureTables(env.DB);
  } catch (error) {
    console.error("waffo-checkout-ensure-tables-failed:", error?.message ?? error);
    return browser ? backToPricing("error")
      : json({ error: "storage_failed", detail: "The checkout could not be started. Please try again." }, 500);
  }

  const reference = generateMerchantReference();
  const orderId = "ord_" + crypto.randomUUID().replace(/-/g, "");

  // The order is persisted BEFORE the buyer leaves for the hosted checkout:
  // buyer session, project, store, mode, tier, period, approved amount, currency.
  try {
    const insert = await env.DB.prepare(
      `INSERT INTO shipsite_orders
         (id, session_id, provider, provider_order_id, tier, period, amount_usd, currency,
          status, created_at, merchant_reference, provider_session_id, store_id, mode, project_id, buyer_subject)
       VALUES (?, ?, 'waffo', NULL, ?, ?, ?, ?, 'pending', ?, ?, NULL, ?, ?, ?, ?)`
    ).bind(orderId, buyer, tier, price.period, price.amount, "USD", Date.now(), reference,
      waffo.storeId, waffo.mode, waffo.project, buyer).run();
    if ((insert?.meta?.changes ?? 0) !== 1) {
      console.error("waffo-checkout-order-insert-unverified:", orderId);
      return browser ? backToPricing("error")
        : json({ error: "storage_failed", detail: "The checkout could not be started. Please try again." }, 500);
    }
  } catch (error) {
    console.error("waffo-checkout-order-insert-failed:", error?.message ?? error);
    return browser ? backToPricing("error")
      : json({ error: "storage_failed", detail: "The checkout could not be started. Please try again." }, 500);
  }

  // Checkout returns to THIS origin (the verified preview/production host),
  // never a placeholder: the return handler joins by our merchant reference.
  const origin = new URL(request.url).origin;
  const successUrl = `${origin}/api/pay/return?ref=${encodeURIComponent(reference)}`;

  let session;
  try {
    const client = createWaffoClient(waffo);
    session = await client.checkout.authenticated.create({
      productId,
      currency: "USD",
      buyerIdentity: buyer,
      successUrl,
      metadata: {
        shipsite_project_id: waffo.project,
        shipsite_tier_id: tier,
        shipsite_period: price.period,
      },
      orderMerchantExternalId: reference,
    });
  } catch (error) {
    console.error("waffo-checkout-create-failed:", error?.message ?? error);
    return browser ? backToPricing("failed")
      : json({ error: "checkout_failed", detail: "The checkout could not be started. Please try again." }, 502);
  }
  const checkoutUrl = typeof session?.checkoutUrl === "string" ? session.checkoutUrl : "";
  const sessionId = typeof session?.sessionId === "string" ? session.sessionId : "";
  if (!checkoutUrl || !sessionId) {
    return browser ? backToPricing("failed")
      : json({ error: "checkout_failed", detail: "The checkout could not be started." }, 502);
  }

  // Bind the returned session to the persisted reference before any redirect.
  const bound = await env.DB.prepare(
    "UPDATE shipsite_orders SET provider_session_id = ? WHERE id = ? AND merchant_reference = ? AND status = 'pending'"
  ).bind(sessionId, orderId, reference).run();
  if ((bound?.meta?.changes ?? 0) !== 1) {
    console.error("waffo-checkout-session-bind-unverified:", orderId);
    return browser ? backToPricing("error")
      : json({ error: "storage_failed", detail: "The checkout could not be started. Please try again." }, 500);
  }

  try {
    await recordServerEvent(env, "checkout_started", {
      provider: "waffo",
      order_id: await digestOrderId(orderId),
      tier,
    }, { probe: request.headers.get("x-shipsite-probe") === "1" });
  } catch (error) {
    console.error("checkout-started-event-failed:", error?.message ?? error);
  }

  const headers = freshBuyer ? { "Set-Cookie": buyerCookie(buyer) } : {};
  if (isGet) return redirect(checkoutUrl, headers);
  return httpResponse({ url: checkoutUrl }, 200, headers);
}

// GET /api/pay/return?ref=... — the hosted checkout returns here. The exact
// original checkout is retrieved SERVER-side with the credentials this Worker
// charges with (GraphQL payments lookup by merchant reference), settled
// payment and every binding are verified, then the shared atomic idempotent
// grant runs. Anything else is left ungranted and redirected with a status.
export async function handleWaffoReturn(request, env) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  const url = new URL(request.url);
  const pricing = "/pricing/";
  const reference = (url.searchParams.get("ref") ?? "").slice(0, 128);
  if (!reference) return redirect(`${pricing}?checkout=invalid`);
  if (!env.DB) return redirect(`${pricing}?checkout=unavailable`);

  const order = await env.DB.prepare(
    "SELECT * FROM shipsite_orders WHERE merchant_reference = ? AND provider = 'waffo' LIMIT 1"
  ).bind(reference).first().catch(() => null);
  if (!order) return redirect(`${pricing}?checkout=unknown_order`);

  // Wrong browser (lost/mismatched buyer session): never grant, never re-attribute.
  const buyer = buyerFromCookie(request);
  if (!buyer || buyer !== order.buyer_subject) return redirect(`${pricing}?checkout=mismatch`);

  const waffo = resolveWaffo(env);
  let payments = null;
  try {
    const client = createWaffoClient(waffo);
    const result = await client.graphql.query({
      query: `query ($ref: String!) {
        payments(filter: { orderMerchantExternalId: { eq: $ref } }) {
          id
          orderId
          status
          orderMerchantExternalId
          snapshotAmountDetails { currency total }
        }
      }`,
      variables: { ref: reference },
    });
    payments = Array.isArray(result?.data?.payments) ? result.data.payments : null;
  } catch (error) {
    console.error("waffo-return-lookup-failed:", error?.message ?? error);
    return redirect(`${pricing}?checkout=unverified`);
  }
  const payment = (payments ?? []).find((entry) => entry?.status === "succeeded") ?? null;
  if (!payment) return redirect(`${pricing}?checkout=pending`);

  // Every binding must hold: provider order id, store, mode, project, amount, currency.
  const providerOrderId = typeof payment.orderId === "string" ? payment.orderId : null;
  if (order.provider_order_id && providerOrderId && order.provider_order_id !== providerOrderId) {
    return redirect(`${pricing}?checkout=mismatch`);
  }
  if (order.store_id && waffo.storeId && order.store_id !== waffo.storeId) return redirect(`${pricing}?checkout=mismatch`);
  if (order.mode && waffo.mode && order.mode !== waffo.mode) return redirect(`${pricing}?checkout=mismatch`);
  if (order.project_id && waffo.project && order.project_id !== waffo.project) return redirect(`${pricing}?checkout=mismatch`);
  const total = Number(payment?.snapshotAmountDetails?.total);
  if (Number.isFinite(total) && total !== Number(order.amount_usd)) return redirect(`${pricing}?checkout=mismatch`);
  const currency = String(payment?.snapshotAmountDetails?.currency ?? "").toUpperCase();
  if (currency && currency !== String(order.currency ?? "USD").toUpperCase()) return redirect(`${pricing}?checkout=mismatch`);

  if (order.status === "refunded") return redirect(`${pricing}?checkout=refused`);
  if (order.status === "paid") return redirect(`${pricing}?checkout=already_active`);

  const granted = await grantWaffoEntitlement(env.DB, order, { providerOrderId });
  if (!granted) return redirect(`${pricing}?checkout=refused`);
  await recordPurchase(env, order);
  return redirect(`${pricing}?checkout=success`);
}

// Join a verified webhook delivery back to THIS project's exact saved order.
// By merchant reference first (survives metadata loss), then by the provider
// order id we recorded. Never the last pending row, never a manual backfill.
async function joinOrder(db, waffo, data) {
  const reference = String(data?.orderMerchantExternalId ?? "").trim();
  if (reference) {
    const byRef = await db.prepare(
      "SELECT * FROM shipsite_orders WHERE merchant_reference = ? AND provider = 'waffo' LIMIT 1"
    ).bind(reference).first().catch(() => null);
    if (byRef) return { order: byRef };
  }
  const providerOrderId = typeof data?.orderId === "string" ? data.orderId : "";
  if (providerOrderId) {
    const byOrder = await db.prepare(
      "SELECT * FROM shipsite_orders WHERE provider = 'waffo' AND provider_order_id = ? LIMIT 1"
    ).bind(providerOrderId).first().catch(() => null);
    if (byOrder) return { order: byOrder };
  }
  return { order: null, reference, providerOrderId };
}

function orderMatchesProvider(order, waffo, mode, data) {
  if (order.store_id !== waffo.storeId) return "store";
  if (mode && order.mode !== mode) return "mode";
  if (order.project_id && waffo.project && order.project_id !== waffo.project) return "project";
  if (typeof data?.merchantProvidedBuyerIdentity === "string" && data.merchantProvidedBuyerIdentity &&
      data.merchantProvidedBuyerIdentity !== order.buyer_subject) return "buyer";
  const charged = data?.chargedAmount ?? data?.amount;
  if (charged !== undefined && charged !== null && Number.isFinite(Number(charged)) &&
      Number(charged) !== Number(order.amount_usd)) return "amount";
  if (typeof data?.currency === "string" && data.currency &&
      data.currency.toUpperCase() !== String(order.currency ?? "USD").toUpperCase()) return "currency";
  const metadataTier = data?.orderMetadata?.shipsite_tier_id;
  if (typeof metadataTier === "string" && metadataTier && metadataTier !== order.tier) return "tier";
  const metadataProject = data?.orderMetadata?.shipsite_project_id;
  if (typeof metadataProject === "string" && metadataProject && waffo.project &&
      metadataProject !== waffo.project) return "project";
  return null;
}

// POST /api/pay/webhook — Waffo signed deliveries. The signature is verified
// FIRST: a missing or invalid signature is a hard 400, never a 503.
export async function handleWaffoWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  const raw = await request.text();
  const signature = request.headers.get("x-waffo-signature");
  const event = verifyWaffoWebhook(raw, signature);
  if (!event) return json({ error: "invalid_signature" }, 400);
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  try {
    await ensureTables(env.DB);
  } catch (error) {
    console.error("waffo-webhook-ensure-tables-failed:", error?.message ?? error);
    return json({ error: "storage_failed" }, 500);
  }

  const waffo = resolveWaffo(env);
  const data = event?.data ?? {};
  const eventType = String(event?.eventType ?? "");
  const eventId = String(event?.eventId || event?.id || "");
  const mode = event?.mode === "prod" ? "live" : event?.mode === "test" ? "test" : null;
  if (!eventId || !eventType) return json({ error: "invalid_event" }, 400);

  // A different store's (or unknown mode's) notification: acknowledge, no side effects.
  if (!waffo.storeId || event?.storeId !== waffo.storeId || !mode || mode !== waffo.mode) {
    console.error("waffo-webhook-foreign:", event?.storeId, mode, eventType);
    return json({ received: true });
  }

  // Deduplicate retries by store, mode, event kind and event id.
  const dedupeKey = `waffo:${waffo.storeId}:${mode}:${eventType}:${eventId}`;
  if (await eventSeen(env.DB, dedupeKey)) return json({ received: true, duplicate: true });

  if (eventType === "order.completed" || eventType === "subscription.payment_succeeded") {
    const orderStatus = String(data?.orderStatus ?? "");
    if (eventType === "order.completed" && orderStatus && orderStatus !== "completed" && orderStatus !== "active") {
      await markEventSeen(env.DB, dedupeKey);
      return json({ received: true, pending: true });
    }
    const { order } = await joinOrder(env.DB, waffo, data);
    if (!order) {
      console.error("waffo-webhook-unjoined:", eventType, eventId, data?.orderMerchantExternalId ?? data?.orderId);
      await markEventSeen(env.DB, dedupeKey);
      return json({ received: true, unjoined: true });
    }
    const mismatch = orderMatchesProvider(order, waffo, mode, data);
    if (mismatch) {
      console.error("waffo-webhook-refused:", mismatch, order.id, eventType);
      await markEventSeen(env.DB, dedupeKey);
      return json({ received: true, refused: mismatch });
    }
    const granted = await grantWaffoEntitlement(env.DB, order, {
      providerOrderId: typeof data?.orderId === "string" ? data.orderId : null,
      periodEnd: typeof data?.currentPeriodEnd === "string" ? data.currentPeriodEnd : null,
    });
    if (!granted) {
      console.error("waffo-webhook-grant-failed:", order.id, eventType);
      return json({ received: true, refused: true });
    }
    await markEventSeen(env.DB, dedupeKey);
    // Deduplicate retries by provider order and event kind: a re-notification
    // of a payment this store already recorded (fresh event id, same order)
    // grants idempotently but must not log a second purchase event.
    const purchaseKey = `waffo:${waffo.storeId}:${mode}:purchase:${order.id}:${
      typeof data?.orderId === "string" ? data.orderId : ""}`;
    const firstPurchase = await markOrderPurchaseSeen(env.DB, purchaseKey);
    if (firstPurchase) await recordPurchase(env, order);
    return json({ received: true, granted: order.id });
  }

  if (eventType === "refund.succeeded") {
    const { order } = await joinOrder(env.DB, waffo, data);
    if (!order) {
      await markEventSeen(env.DB, dedupeKey);
      return json({ received: true, unjoined: true });
    }
    if (order.status !== "refunded") {
      await env.DB.prepare("UPDATE shipsite_orders SET status = 'refunded' WHERE id = ?").bind(order.id).run();
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE order_id = ?")
        .bind(Date.now(), order.id).run();
    }
    await markEventSeen(env.DB, dedupeKey);
    try {
      await recordServerEvent(env, "refund", {
        provider: "waffo",
        order_id: await digestOrderId(order.id),
        amount_usd: order.amount_usd,
      });
    } catch { /* best effort */ }
    return json({ received: true, refunded: order.id });
  }

  if (eventType === "subscription.canceled" || eventType === "order.canceled") {
    const { order } = await joinOrder(env.DB, waffo, data);
    if (order) {
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'canceled', updated_at = ? WHERE order_id = ?")
        .bind(Date.now(), order.id).run();
    }
    await markEventSeen(env.DB, dedupeKey);
    return json({ received: true, canceled: Boolean(order) });
  }

  // Unrelated notification: acknowledge, no side effects.
  await markEventSeen(env.DB, dedupeKey);
  return json({ received: true });
}

// POST /api/pay/portal — the Waffo subscription management/cancel link for a
// subscribed buyer (this browser's guest identity).
export async function handleWaffoPortal(request, env) {
  // data-shipsite-billing-portal is a real anchor: GET with a browser Accept
  // redirects to Waffo's hosted portal; JSON callers keep the API contract.
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  }
  const url = new URL(request.url);
  const browser = (request.headers.get("accept") ?? "").includes("text/html");
  const noPortal = (status) => redirect(`${url.origin}/pricing/?portal=${status}`);
  const buyer = buyerFromCookie(request);
  if (!buyer) {
    return browser ? noPortal("none")
      : json({ error: "no_subscription", detail: "No active subscription was found for this browser." }, 403);
  }
  const waffo = resolveWaffo(env);
  if (!waffo.keysBound) {
    return browser ? noPortal("unavailable")
      : json({ error: "payment_not_connected", detail: "Billing management is not connected yet." }, 503);
  }
  if (!env.DB) return browser ? noPortal("unavailable") : json({ error: "storage_unavailable" }, 503);
  let entitlement = null;
  try {
    entitlement = await env.DB.prepare(
      "SELECT tier, status FROM shipsite_entitlements WHERE subject = ? AND status = 'active' LIMIT 1"
    ).bind(buyer).first();
  } catch (error) {
    console.error("waffo-portal-lookup-failed:", error?.message ?? error);
    return json({ error: "storage_failed" }, 500);
  }
  if (!entitlement) return browser ? noPortal("none") : json({ error: "no_subscription", detail: "No active subscription was found for this browser." }, 404);
  try {
    const client = createWaffoClient(waffo);
    const link = await client.auth.createCustomerPortalLink({ storeId: waffo.storeId, buyerIdentity: buyer });
    const portalUrl = typeof link?.portalUrl === "string" ? link.portalUrl : "";
    if (!portalUrl) throw new Error("no_portal_url");
    return browser ? redirect(portalUrl) : json({ url: portalUrl });
  } catch (error) {
    console.error("waffo-portal-failed:", error?.message ?? error);
    return browser ? noPortal("failed")
      : json({ error: "portal_failed", detail: "The billing portal could not be opened. Please try again." }, 502);
  }
}

// The single /api/pay/* entry point worker.mjs routes to. A throw here is
// Error 1101 for the visitor; every handler failure lands on a real answer:
// browser callers go back to pricing with checkout=error, the provider's
// webhook gets a 500 it will retry, API callers get JSON.
export async function handleWaffoPay(request, env) {
  const url = new URL(request.url);
  try {
    switch (url.pathname.replace(/^\/api\/pay\/?/, "")) {
      case "webhook": return handleWaffoWebhook(request, env);
      case "status": return handleWaffoStatus(request, env);
      case "plan": return handleWaffoPlan(request, env);
      case "checkout": return handleWaffoCheckout(request, env);
      case "return": return handleWaffoReturn(request, env);
      case "portal": return handleWaffoPortal(request, env);
      default: return json({ error: "not_found" }, 404);
    }
  } catch (error) {
    console.error("waffo-pay-unhandled:", url.pathname, error?.message ?? error);
    const isWebhook = url.pathname.startsWith("/api/pay/webhook");
    const browser = !isWebhook && (request.headers.get("accept") ?? "").includes("text/html");
    if (browser) return redirect(new URL("/pricing/?checkout=error", url.origin).toString());
    return json(
      { error: isWebhook ? "webhook_failed" : "checkout_failed", detail: "The checkout could not be started. Please try again." },
      500,
    );
  }
}
