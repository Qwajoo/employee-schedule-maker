// Waffo payments for Employee Schedule Maker (owner-accounts.md).
// Tiers fixed by the selling task: pro ($9/month) and pro-annual ($90/year).
// Never Stripe: no api.stripe.com, no STRIPE_PRICE_*, no Stripe keys.

import { WaffoPancake, verifyWebhook } from "@waffo/pancake-ts";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

export const PLAN_CATALOG = {
  pro: {
    id: "pro",
    name: "Pro Monthly",
    amountUsd: 9,
    amountMinor: 900,
    currency: "USD",
    period: "monthly",
    interval: "month",
    productVar: "WAFFO_PRODUCT_PRO",
    limits: { maxEmployees: 50, maxWeeks: 4, unlimitedExports: true },
  },
  "pro-annual": {
    id: "pro-annual",
    name: "Pro Annual",
    amountUsd: 90,
    amountMinor: 9000,
    currency: "USD",
    period: "yearly",
    interval: "year",
    productVar: "WAFFO_PRODUCT_PRO_ANNUAL",
    limits: { maxEmployees: 50, maxWeeks: 4, unlimitedExports: true },
  },
};

export const FREE_LIMITS = { maxEmployees: 5, maxWeeks: 1, unlimitedExports: false };

const schemaPromises = new WeakMap();

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function isProdEnv(env) {
  return String(env.SHIPSITE_ENVIRONMENT || env.ENVIRONMENT || "").toLowerCase() === "production";
}

function paymentMode(env) {
  return isProdEnv(env) ? "live" : "test";
}

function paymentCredentials(env) {
  if (isProdEnv(env)) {
    return { merchantId: env.PAYMENT_MERCHANT_ID || "", privateKey: env.PAYMENT_PRIVATE_KEY || "", mode: "live" };
  }
  return { merchantId: env.PAYMENT_TEST_MERCHANT_ID || "", privateKey: env.PAYMENT_TEST_PRIVATE_KEY || "", mode: "test" };
}

export function waffoClient(env) {
  const { merchantId, privateKey } = paymentCredentials(env);
  if (!merchantId || !privateKey) return null;
  return new WaffoPancake({ merchantId, privateKey, environment: isProdEnv(env) ? "prod" : "test" });
}

function productIdFor(env, tierId) {
  const entry = PLAN_CATALOG[tierId];
  return entry ? String(env[entry.productVar] || "").trim() : "";
}

function sha256Hex(text) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then((digest) =>
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

function cookieValue(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try { return decodeURIComponent(part.slice(eq + 1).trim()); } catch { return part.slice(eq + 1).trim(); }
    }
  }
  return null;
}

const GUEST_COOKIE = "shipsite_guest_token";
const GUEST_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

function guestCookieHeader(token) {
  return `${GUEST_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${GUEST_COOKIE_MAX_AGE}`;
}

function issueGuestToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function getGuestTokenHash(request) {
  const token = cookieValue(request, GUEST_COOKIE);
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) return { token: null, tokenHash: null };
  return { token, tokenHash: await sha256Hex(token) };
}

async function safeAlter(db, sql) {
  try { await db.prepare(sql).run(); } catch { /* column already exists or mock without ALTER */ }
}

export async function ensureBillingSchema(db) {
  if (!db) return;
  let pending = schemaPromises.get(db);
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
        created_at INTEGER
      )`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_entitlements (
        subject TEXT,
        tier TEXT,
        status TEXT,
        order_id TEXT,
        provider TEXT,
        subscription_id TEXT,
        current_period_end TEXT,
        updated_at INTEGER
      )`).run().catch(() => {});
      await db.prepare(`CREATE TABLE IF NOT EXISTS waffo_grants (
        grant_key TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        tier TEXT NOT NULL,
        mode TEXT NOT NULL,
        store_id TEXT NOT NULL,
        amount_usd REAL NOT NULL,
        currency TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS waffo_events (
        event_key TEXT PRIMARY KEY,
        event_type TEXT,
        order_id TEXT,
        created_at INTEGER NOT NULL
      )`).run();
      for (const sql of [
        "ALTER TABLE shipsite_orders ADD COLUMN merchant_ref TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN checkout_id TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN user_sub TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN user_email TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN buyer_token_hash TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN project_id TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN store_id TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN mode TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN product_id TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN amount_minor INTEGER",
        "ALTER TABLE shipsite_orders ADD COLUMN grant_key TEXT",
        "ALTER TABLE shipsite_orders ADD COLUMN granted_at INTEGER",
        "ALTER TABLE shipsite_orders ADD COLUMN updated_at INTEGER",
        "ALTER TABLE shipsite_entitlements ADD COLUMN user_sub TEXT",
        "ALTER TABLE shipsite_entitlements ADD COLUMN mode TEXT",
      ]) await safeAlter(db, sql);
      await safeAlter(db, "CREATE UNIQUE INDEX IF NOT EXISTS idx_waffo_orders_ref ON shipsite_orders(merchant_ref)");
    })().catch((error) => { schemaPromises.delete(db); throw error; });
    schemaPromises.set(db, pending);
  }
  return pending;
}

async function getBuyerSession(request, env) {
  const token = cookieValue(request, "shipsite_session");
  if (!token || !env.DB) return null;
  try {
    await ensureBillingSchema(env.DB);
    const tokenHash = await sha256Hex(token);
    const row = await env.DB
      .prepare("SELECT id, token_hash, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?")
      .bind(tokenHash).first();
    if (!row) return null;
    const raw = String(row.expires_at ?? "");
    const expiresAt = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
    if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) return null;
    return { id: row.id, tokenHash, userSub: row.user_sub || "", userEmail: row.user_email || "" };
  } catch {
    return null;
  }
}

function wantsHtml(request) {
  const accept = String(request.headers.get("accept") || "").toLowerCase();
  return accept.includes("text/html");
}

function keptPath(value, siteOrigin) {
  if (typeof value !== "string" || value.length > 512) return null;
  if (!/^\/(?![/\\])/.test(value) || /[\\\s\u0000-\u001f\u007f]|%5c/i.test(value) || /^\/%2f/i.test(value)) return null;
  try {
    const url = new URL(value, siteOrigin);
    return url.origin === new URL(siteOrigin).origin ? url.pathname + url.search : null;
  } catch { return null; }
}

function backPathFor(request, url, siteOrigin) {
  let referer = null;
  try {
    const r = new URL(request.headers.get("referer") || "");
    if (r.origin === siteOrigin) referer = r.pathname + r.search;
  } catch { /* ignore */ }
  return keptPath(url.searchParams.get("from"), siteOrigin) || keptPath(referer, siteOrigin) || "/";
}

function signInRedirect(request, targetPathAndQuery) {
  const returnTo = targetPathAndQuery || "/";
  const location = `/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`;
  if (!wantsHtml(request)) {
    return json({ error: "sign_in_required", signInUrl: location, returnTo }, 401);
  }
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}

function parseAmountMinor(value) {
  if (value === null || value === undefined) return null;
  const num = Number(String(value).replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(num)) return null;
  // GraphQL display amounts are decimals like "9.00"; minor amounts are integers like 900.
  if (Number.isInteger(num) && num >= 100) return num;
  return Math.round(num * 100);
}

function periodMatches(entry, raw) {
  if (raw === null || raw === undefined || raw === "") return true;
  const s = String(raw).toLowerCase();
  if (entry.period === "monthly") return s.includes("month");
  return s.includes("year") || s.includes("annual");
}

// Atomic idempotent grant keyed by store, mode and Waffo order id.
// Used by the signed webhook AND the verified return / plan refresh paths.
export async function grantPaidOrder(env, savedOrder, verification) {
  const db = env.DB;
  const storeId = String(env.WAFFO_STORE_ID || "");
  const mode = paymentMode(env);
  const waffoOrderId = String(verification.orderId || "");
  if (!db || !waffoOrderId || savedOrder.status === "refunded") return false;
  const grantKey = `${storeId}:${mode}:${waffoOrderId}`;
  const subject = savedOrder.user_sub ? `user:${savedOrder.user_sub}` : (savedOrder.user_email || savedOrder.session_id || savedOrder.id);
  const now = Date.now();
  const periodEnd = new Date(now + (PLAN_CATALOG[savedOrder.tier]?.period === "yearly" ? 366 : 32) * 86400000).toISOString();

  const existing = await db.prepare("SELECT grant_key FROM waffo_grants WHERE grant_key = ?").bind(grantKey).first();
  if (existing && savedOrder.status === "granted") return true;

  await db.prepare("INSERT OR IGNORE INTO waffo_grants (grant_key, order_id, subject, tier, mode, store_id, amount_usd, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(grantKey, savedOrder.id, subject, savedOrder.tier, mode, storeId, savedOrder.amount_usd, savedOrder.currency || "USD", now).run();

  await db.prepare("UPDATE shipsite_orders SET status = 'granted', provider_order_id = ?, grant_key = ?, granted_at = COALESCE(granted_at, ?), updated_at = ? WHERE id = ? AND status != 'refunded'")
    .bind(waffoOrderId, grantKey, now, now, savedOrder.id).run();

  const subjects = [...new Set([subject, savedOrder.user_sub, savedOrder.user_email].filter(Boolean))];
  for (const s of subjects) {
    try {
      await db.prepare("INSERT OR REPLACE INTO shipsite_entitlements (subject, tier, status, order_id, provider, subscription_id, current_period_end, updated_at, user_sub, mode) VALUES (?, ?, 'active', ?, 'waffo', ?, ?, ?, ?, ?)")
        .bind(s, savedOrder.tier, savedOrder.id, waffoOrderId, periodEnd, now, savedOrder.user_sub || "", mode).run();
    } catch {
      try {
        await db.prepare("INSERT OR REPLACE INTO shipsite_entitlements (subject, tier, status, order_id, provider, subscription_id, current_period_end, updated_at) VALUES (?, ?, 'active', ?, 'waffo', ?, ?, ?)")
          .bind(s, savedOrder.tier, savedOrder.id, waffoOrderId, periodEnd, now).run();
      } catch { /* best effort secondary subject key */ }
    }
  }
  return true;
}

// Server-side retrieval and verification of the exact original Waffo checkout order.
// Never trusts a success URL, session id, email or tier on its own.
async function verifySavedOrderWithProvider(env, savedOrder) {
  const client = waffoClient(env);
  if (!client) return { ok: false, reason: "missing_keys" };
  const entry = PLAN_CATALOG[savedOrder.tier];
  if (!entry) return { ok: false, reason: "unknown_tier" };
  const storeId = String(env.WAFFO_STORE_ID || "");
  if (!storeId || String(savedOrder.store_id || storeId) !== storeId) return { ok: false, reason: "store_mismatch" };
  if (savedOrder.project_id && savedOrder.project_id !== env.SHIPSITE_PROJECT_ID) return { ok: false, reason: "project_mismatch" };
  const expectedAmountMinor = entry.amountMinor;
  const expectedProduct = productIdFor(env, savedOrder.tier);

  const ref = String(savedOrder.merchant_ref || "");
  if (!ref || ref.length > 128) return { ok: false, reason: "missing_reference" };

  try {
    // Look up by the persisted merchant reference, never by "last pending row" or buyer email.
    const listQuery = `query($storeId: String!, $ref: String!) {
      sub: subscriptionOrders(storeId: $storeId, filter: { orderMerchantExternalId: { eq: $ref } }) {
        id status billingPeriod orderMerchantExternalId buyerEmail metadata
        priceSnapshot { currency total subtotal taxAmount }
        currentPeriodEnd createdAt
      }
      one: onetimeOrders(storeId: $storeId, filter: { orderMerchantExternalId: { eq: $ref } }) {
        id status orderMerchantExternalId buyerEmail currency metadata
        priceSnapshot { currency total subtotal taxAmount }
        createdAt
      }
    }`;
    const res = await client.graphql.query({ query: listQuery, variables: { storeId, ref } });
    const data = res?.data ?? res ?? {};
    const subs = Array.isArray(data.sub) ? data.sub : [];
    const ones = Array.isArray(data.one) ? data.one : [];
    const all = [...subs.map((o) => ({ ...o, _kind: "sub" })), ...ones.map((o) => ({ ...o, _kind: "one" }))];
    if (!all.length) return { ok: false, reason: "order_not_found" };
    // If the checkout session id is known, prefer an order bound to it or unique merchant ref.
    const candidates = all.filter((o) => String(o.orderMerchantExternalId || "") === ref);
    if (candidates.length !== 1) return { ok: false, reason: "ambiguous_order" };
    const order = candidates[0];
    if (String(order.orderMerchantExternalId) !== ref) return { ok: false, reason: "ref_mismatch" };

    const meta = order.metadata && typeof order.metadata === "object" ? order.metadata : null;
    if (meta?.shipsite_project_id && meta.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) return { ok: false, reason: "project_mismatch" };
    if (meta?.shipsite_tier_id && meta.shipsite_tier_id !== savedOrder.tier) return { ok: false, reason: "tier_mismatch" };

    // Detailed order view for subscription payments and discount fields.
    let detail = null;
    if (order._kind === "sub") {
      try {
        const dRes = await client.graphql.query({
          query: `query($id: String!) {
            subscriptionOrder(id: $id) {
              id status billingPeriod currentPeriodEnd
              priceSnapshot { currency total specialPhase { total discountAmount } regularPhase { total discountAmount } }
              discount { status discountAmount { display } }
              payments { id status periodNumber refundStatus snapshotAmountDetails { total currency listTotal discountAmount } }
            }
          }`,
          variables: { id: String(order.id) },
        });
        detail = dRes?.data?.subscriptionOrder ?? dRes?.subscriptionOrder ?? null;
      } catch { detail = null; }
    }

    const status = String((detail && detail.status) || order.status || "").toLowerCase();
    const settledStatus = order._kind === "one" ? status === "completed" : (status === "active" || status === "paid" || status === "completed");
    if (!settledStatus) return { ok: false, reason: "unsettled_status", status };

    const currency = String(order.currency || order.priceSnapshot?.currency || detail?.priceSnapshot?.currency || "").toUpperCase();
    if (currency !== entry.currency) return { ok: false, reason: "currency_mismatch" };

    const payments = Array.isArray(detail?.payments) ? detail.payments : [];
    let paidMinor = null;
    if (payments.length) {
      const firstPeriodPayments = payments.filter((p) => p.periodNumber === undefined || p.periodNumber === null || Number(p.periodNumber) === 1 || payments.indexOf(p) === 0);
      const succeeded = firstPeriodPayments.filter((p) => String(p.status).toLowerCase() === "succeeded" && !p.refundStatus);
      if (!succeeded.length) return { ok: false, reason: "no_succeeded_payment" };
      paidMinor = parseAmountMinor(succeeded[0].snapshotAmountDetails?.total);
      const discountMinor = parseAmountMinor(succeeded[0].snapshotAmountDetails?.discountAmount) || 0;
      if (discountMinor > 0) return { ok: false, reason: "unexpected_discount" };
    } else {
      if (order._kind === "sub" && status !== "active") return { ok: false, reason: "no_payment_evidence" };
      paidMinor = parseAmountMinor(order.priceSnapshot?.total);
    }
    if (paidMinor === null || paidMinor !== expectedAmountMinor) return { ok: false, reason: "amount_mismatch", paidMinor };

    const regularDiscount = parseAmountMinor(detail?.priceSnapshot?.regularPhase?.discountAmount) || 0;
    if (regularDiscount > 0) return { ok: false, reason: "unexpected_discount" };

    const snapPeriod = detail?.billingPeriod || order.billingPeriod;
    if (!periodMatches(entry, snapPeriod)) return { ok: false, reason: "wrong_interval" };

    if (savedOrder.checkout_id && order.sessionId && String(order.sessionId) !== String(savedOrder.checkout_id)) {
      return { ok: false, reason: "session_mismatch" };
    }

    return { ok: true, orderId: String(order.id), detail: detail || order };
  } catch (error) {
    console.error("waffo_verify_failed", String(error?.message || error).slice(0, 200));
    return { ok: false, reason: "lookup_failed" };
  }
}

async function refreshBuyerOrders(request, env) {
  const session = await getBuyerSession(request, env);
  if (!env.DB) return null;
  const guest = await getGuestTokenHash(request);
  if (!session && !guest.tokenHash) return null;
  const db = env.DB;
  await ensureBillingSchema(db);
  const hash1 = session?.tokenHash || guest.tokenHash || "__none1__";
  const hash2 = (!session ? null : guest.tokenHash) || "__none2__";
  const sub = session?.userSub || "__none_sub__";
  const sid = session?.id || "__none_sid__";
  const where = "(user_sub = ? OR buyer_token_hash = ? OR buyer_token_hash = ? OR (user_sub IS NULL AND session_id = ?))";
  // Also join orders made as a guest in this browser that later became bound to this user on return.
  const rows = await db.prepare(`SELECT * FROM shipsite_orders WHERE ${where} ORDER BY created_at DESC LIMIT 8`)
    .bind(sub, hash1, hash2, sid).all().catch(() => ({ results: [] }));
  const list = rows?.results || [];
  for (const order of list) {
    if (order.status === "granted" || order.status === "refunded") continue;
    if (!order.merchant_ref) continue;
    // Only bind to this buyer's user_sub once verified and buyer owns the session.
    const verified = await verifySavedOrderWithProvider(env, order);
    if (verified.ok) {
      if (session?.userSub) {
        await db.prepare("UPDATE shipsite_orders SET user_sub = COALESCE(user_sub, ?), user_email = COALESCE(user_email, ?) WHERE id = ?")
          .bind(session.userSub || null, session.userEmail || null, order.id).run();
      }
      await grantPaidOrder(env, { ...order, user_sub: order.user_sub || session?.userSub || null }, verified);
    }
  }
  const granted = await db.prepare(`SELECT * FROM shipsite_orders WHERE status = 'granted' AND ${where} ORDER BY granted_at DESC LIMIT 1`)
    .bind(sub, hash1, hash2, sid).first().catch(() => null);
  return { session, activeOrder: granted || null };
}

async function handleCheckout(request, env) {
  const url = new URL(request.url);
  const planParam = url.searchParams.get("plan") || "";
  const siteOrigin = url.origin;
  // Guest checkout is allowed: a guest cookie binds the pending order to this browser,
  // and a signed-in session attaches user_sub / user_email as before. Never force Google sign-in.
  const session = await getBuyerSession(request, env);
  const guest = session ? { token: null, tokenHash: null } : await getGuestTokenHash(request);
  let guestToken = guest.token;
  let buyerTokenHash = session ? session.tokenHash : guest.tokenHash;
  if (!session && !buyerTokenHash) {
    guestToken = issueGuestToken();
    buyerTokenHash = await sha256Hex(guestToken);
  }

  const entry = PLAN_CATALOG[planParam];
  if (!entry) return json({ error: "unknown_plan", plan: planParam || null }, 400);
  const productId = productIdFor(env, entry.id);
  if (!productId) return json({ error: "missing_price", plan: entry.id }, 503);
  const client = waffoClient(env);
  if (!client) return json({ error: "keys_unavailable" }, 503);
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);

  await ensureBillingSchema(env.DB);
  const merchantRef = `esm_${crypto.randomUUID().replace(/-/g, "")}`.slice(0, 128);
  const internalOrderId = `ord_${crypto.randomUUID().replace(/-/g, "")}`;
  const back = backPathFor(request, url, siteOrigin);
  const successUrl = `${siteOrigin}/api/pay/return?ref=${encodeURIComponent(merchantRef)}&back=${encodeURIComponent(back)}`;
  const now = Date.now();

  // Persist opaque order and merchant reference BEFORE calling provider / redirecting.
  await env.DB.prepare(`INSERT INTO shipsite_orders
    (id, session_id, provider, provider_order_id, tier, period, amount_usd, currency, status, created_at,
     merchant_ref, user_sub, user_email, buyer_token_hash, project_id, store_id, mode, product_id, amount_minor, updated_at)
    VALUES (?, ?, 'waffo', NULL, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      internalOrderId, session ? session.id : null, entry.id, entry.period, entry.amountUsd, entry.currency,
      now, merchantRef, session?.userSub || null, session?.userEmail || null, buyerTokenHash,
      String(env.SHIPSITE_PROJECT_ID || ""), String(env.WAFFO_STORE_ID || ""), paymentMode(env),
      productId, entry.amountMinor, now
    ).run();

  try {
    const params = {
      productId,
      currency: entry.currency,
      successUrl,
      metadata: {
        shipsite_project_id: String(env.SHIPSITE_PROJECT_ID || ""),
        shipsite_tier_id: String(entry.id),
        order_ref: String(merchantRef),
      },
      orderMerchantExternalId: merchantRef,
    };
    if (session?.userEmail) params.buyerEmail = session.userEmail;
    const created = await client.checkout.anonymous.create(params);
    const checkoutUrl = String(created?.checkoutUrl || "");
    const sessionId = String(created?.sessionId || "");
    if (!checkoutUrl || !/^https:\/\//i.test(checkoutUrl)) {
      console.error("waffo_checkout_failed invalid session response");
      return json({ error: "checkout_session_invalid", detail: "The payment provider did not return a valid hosted checkout URL. Please try again shortly." }, 502);
    }
    // Bind returned checkout session id to our saved order (keyed by merchant ref / internal id) before redirect.
    await env.DB.prepare("UPDATE shipsite_orders SET checkout_id = ?, updated_at = ? WHERE id = ? AND merchant_ref = ? AND status = 'pending'")
      .bind(sessionId || null, Date.now(), internalOrderId, merchantRef).run();
    const headers = { Location: checkoutUrl, "Cache-Control": "no-store" };
    if (!session && guestToken) headers["Set-Cookie"] = guestCookieHeader(guestToken);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("waffo_checkout_failed", String(error?.message || error).slice(0, 200));
    return json({ error: "checkout_creation_failed", detail: "We could not create a hosted checkout session right now. No charge was made; please try again shortly." }, 502);
  }
}

async function handleReturn(request, env) {
  const url = new URL(request.url);
  const ref = String(url.searchParams.get("ref") || "").trim();
  const session = await getBuyerSession(request, env);
  const guest = await getGuestTokenHash(request);
  let back = keptPath(url.searchParams.get("back"), url.origin) || "/pricing/";
  let granted = false;

  if (ref && env.DB) {
    await ensureBillingSchema(env.DB);
    const order = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE merchant_ref = ?").bind(ref).first();
    if (order) {
      const guestOwns = Boolean(guest.tokenHash && order.buyer_token_hash === guest.tokenHash);
      const sessionOwns = Boolean(session && (
        (order.user_sub && String(order.user_sub) === String(session.userSub)) ||
        (!order.user_sub && (order.buyer_token_hash === session.tokenHash || order.session_id === session.id))
      ));
      // Guest token cookie or matching merchant reference reaches return; verification with Waffo still decides any grant.
      const ownsOrder = sessionOwns || guestOwns || Boolean(order.merchant_ref && order.merchant_ref === ref);
      if (ownsOrder) {
        if (!order.user_sub && session?.userSub) {
          await env.DB.prepare("UPDATE shipsite_orders SET user_sub = ?, user_email = COALESCE(user_email, ?) WHERE id = ?")
            .bind(session.userSub, session.userEmail || null, order.id).run();
        }
        const savedOrder = { ...order, user_sub: order.user_sub || session?.userSub || null, user_email: order.user_email || session?.userEmail || null };
        const verified = await verifySavedOrderWithProvider(env, savedOrder);
        if (verified.ok) {
          granted = await grantPaidOrder(env, savedOrder, verified);
        }
      }
    }
  }

  const sep = back.includes("?") ? "&" : "?";
  const location = `${back}${sep}${granted ? "checkout=success" : "checkout=pending"}`;
  const headers = { Location: location, "Cache-Control": "no-store" };
  return new Response(null, { status: 302, headers });
}

async function handlePlan(request, env) {
  const plans = {
    free: { ...FREE_LIMITS, tier: "free", priceUsd: 0, interval: null },
    pro: { ...PLAN_CATALOG.pro.limits, tier: "pro", priceUsd: 9, amount: 900, currency: "USD", interval: "month", period: "monthly" },
    "pro-annual": { ...PLAN_CATALOG.pro.limits, tier: "pro-annual", priceUsd: 90, amount: 9000, currency: "USD", interval: "year", period: "yearly" },
  };
  const refreshed = await refreshBuyerOrders(request, env);
  const activeOrder = refreshed?.activeOrder || null;
  const tier = activeOrder ? activeOrder.tier : "free";
  const paid = tier !== "free";
  return json({
    paid,
    plan: tier,
    tier,
    limits: paid && plans[tier] ? plans[tier] : plans.free,
    used: { exports: 0, employees: 0, weeks: 1 },
    plans,
  });
}

async function handlePortal(request, env) {
  const url = new URL(request.url);
  const session = await getBuyerSession(request, env);
  const guest = await getGuestTokenHash(request);
  if (!session && !guest.tokenHash) return signInRedirect(request, "/api/pay/portal");
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  await ensureBillingSchema(env.DB);
  const order = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE status = 'granted' AND (user_sub = ? OR user_email = ? OR buyer_token_hash = ?) ORDER BY granted_at DESC LIMIT 1")
    .bind(session?.userSub || "__none__", session?.userEmail || guest.tokenHash || "__none_email__", session?.tokenHash || guest.tokenHash || "__none_hash__").first();
  if (!order || !order.provider_order_id) {
    return wantsHtml(request) ? Response.redirect(`${url.origin}/?billing=unavailable`, 302) : json({ error: "no_active_subscription" }, 404);
  }
  // Waffo customer billing portal link via official SDK (createCustomerPortalLink).
  try {
    const client = waffoClient(env);
    if (client?.auth && typeof client.auth.createCustomerPortalLink === "function") {
      let buyerIdentity = session?.userEmail || order.user_email || "";
      if (!buyerIdentity) {
        const res = await client.graphql.query({
          query: `query PortalOrderBuyer($id: String!) { subscriptionOrder(id: $id) { id buyerEmail } }`,
          variables: { id: String(order.provider_order_id) },
        });
        buyerIdentity = String(res?.data?.subscriptionOrder?.buyerEmail || "");
      }
      if (!buyerIdentity) buyerIdentity = session?.userSub || guest.tokenHash || "";
      if (buyerIdentity) {
        const cs = await client.auth.createCustomerPortalLink({
          storeId: String(env.WAFFO_STORE_ID || ""),
          buyerIdentity,
        });
        const portalUrl = String(cs?.portalUrl || "");
        if (portalUrl && /^https:\/\//i.test(portalUrl)) {
          return Response.redirect(portalUrl, 302);
        }
      }
    }
  } catch (error) {
    console.error("waffo_portal_failed", String(error?.message || error).slice(0, 200));
  }
  return wantsHtml(request)
    ? Response.redirect(`${url.origin}/?billing=manage`, 302)
    : json({ ok: true, orderId: order.provider_order_id, manageUrl: null });
}

async function handleStatus(request, env) {
  const creds = paymentCredentials(env);
  const products = {
    pro: productIdFor(env, "pro"),
    "pro-annual": productIdFor(env, "pro-annual"),
  };
  const keysBound = Boolean(creds.merchantId && creds.privateKey);
  return json({
    provider: "waffo",
    keysBound,
    mode: creds.mode,
    project: env.SHIPSITE_PROJECT_ID || "",
    products,
    productIds: [products.pro, products["pro-annual"]].filter(Boolean),
    plans: {
      pro: { id: products.pro, project: env.SHIPSITE_PROJECT_ID || "", mode: creds.mode, tier: "pro", active: Boolean(products.pro), currency: "USD", amount: 9, amountMinor: 900, interval: "month" },
      "pro-annual": { id: products["pro-annual"], project: env.SHIPSITE_PROJECT_ID || "", mode: creds.mode, tier: "pro-annual", active: Boolean(products["pro-annual"]), currency: "USD", amount: 90, amountMinor: 9000, interval: "year" },
    },
    selling: Boolean(keysBound && products.pro && products["pro-annual"]),
  });
}

export async function handleWaffoWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const rawBody = await request.text();
  const sig = request.headers.get("x-waffo-signature") || "";
  if (!sig) return json({ error: "invalid_signature" }, 401);

  const creds = paymentCredentials(env);
  const waffoEnv = creds.mode === "live" ? "prod" : "test";
  let event;
  try {
    const verified = verifyWebhook(rawBody, sig, { environment: waffoEnv });
    if (!verified || verified === false) return json({ error: "invalid_signature" }, 401);
    event = (typeof verified === "object" && (verified.eventType || verified.data))
      ? verified
      : JSON.parse(rawBody);
  } catch {
    return json({ error: "invalid_signature" }, 401);
  }
  if (!event || typeof event !== "object") return json({ error: "invalid_event" }, 400);

  const eventMode = String(event.mode || "").toLowerCase();
  if (eventMode && eventMode !== waffoEnv) return json({ error: "wrong_environment" }, 403);
  if (event.storeId && String(event.storeId) !== String(env.WAFFO_STORE_ID || "")) {
    return json({ received: true }, 200);
  }

  const eventType = String(event.eventType || request.headers.get("x-waffo-event") || "");
  const data = event.data && typeof event.data === "object" ? event.data : {};
  const metadata = data.metadata && typeof data.metadata === "object" ? data.metadata : null;

  // Project metadata, when present, must match this project before any grant or side effect.
  if (metadata?.shipsite_project_id && metadata.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) {
    return json({ received: true }, 200);
  }

  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  await ensureBillingSchema(env.DB);

  // Refunds: deduplicate by refund id, revoke the matching saved order only.
  if (/refund/i.test(eventType)) {
    const refundId = String(data.refundId || data.id || event.eventId || event.id || "");
    if (!refundId) return json({ received: true }, 200);
    const eventKey = `refund:${refundId}`;
    const seen = await env.DB.prepare("SELECT event_key FROM waffo_events WHERE event_key = ?").bind(eventKey).first();
    if (seen) return json({ received: true, duplicate: true });
    const ref = String(data.orderMerchantExternalId || metadata?.order_ref || "");
    const wOrderId = String(data.orderId || data.order_id || "");
    let order = ref
      ? await env.DB.prepare("SELECT * FROM shipsite_orders WHERE merchant_ref = ?").bind(ref).first()
      : null;
    if (!order && wOrderId) {
      order = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE provider_order_id = ? AND mode = ?").bind(wOrderId, creds.mode).first();
    }
    await env.DB.prepare("INSERT OR IGNORE INTO waffo_events (event_key, event_type, order_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(eventKey, eventType, order?.id || null, Date.now()).run();
    if (order) {
      await env.DB.prepare("UPDATE shipsite_orders SET status = 'refunded', updated_at = ? WHERE id = ?").bind(Date.now(), order.id).run();
      await env.DB.prepare("UPDATE shipsite_entitlements SET status = 'refunded', updated_at = ? WHERE order_id = ?").bind(Date.now(), order.id).run().catch(() => {});
    }
    return json({ received: true });
  }

  const payable = eventType === "order.completed" || eventType === "checkout.completed" ||
    eventType === "subscription.activated" || eventType === "subscription.payment_succeeded";
  if (!payable) return json({ received: true }, 200);

  // Dedup retries by provider order + event kind.
  const dedupOrderId = String(data.orderId || data.id || event.eventId || "");
  const dedupKey = `event:${dedupOrderId}:${eventType}`;
  if (dedupOrderId) {
    const seen = await env.DB.prepare("SELECT event_key FROM waffo_events WHERE event_key = ?").bind(dedupKey).first();
    if (seen) return json({ received: true, duplicate: true });
  }

  // Find saved order by merchant reference first. Never infer buyer from last pending row.
  const ref = String(data.orderMerchantExternalId || metadata?.order_ref || "").trim();
  let order = ref
    ? await env.DB.prepare("SELECT * FROM shipsite_orders WHERE merchant_ref = ? AND mode = ?").bind(ref, creds.mode).first()
    : null;

  if (!order) {
    // Signed event lacks a merchant reference: require a verified server-side lookup that joins
    // this exact checkout session to this order and returns its persisted merchant reference.
    const sessionId = String(data.sessionId || data.checkoutSessionId || data.checkoutSession?.id || "");
    if (!sessionId) return json({ received: true, unmatched: true });
    const byCheckout = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE checkout_id = ? AND mode = ?").bind(sessionId, creds.mode).first();
    if (!byCheckout) return json({ received: true, unverified: true });
    const verifiedLookup = await verifySavedOrderWithProvider(env, byCheckout);
    if (!verifiedLookup.ok) return json({ received: true, unverified: true });
    order = byCheckout;
  }

  // Record verified checkout association from provider order lookup; then run server-side verification.
  const verified = await verifySavedOrderWithProvider(env, order);
  if (!verified.ok) {
    // Leave pending/unverified order ungranted; record event as received without grant.
    return json({ received: true, granted: false }, 200);
  }
  const granted = await grantPaidOrder(env, order, verified);
  if (dedupOrderId && granted) {
    await env.DB.prepare("INSERT OR IGNORE INTO waffo_events (event_key, event_type, order_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(dedupKey, eventType, order.id, Date.now()).run();
  }
  return json({ received: true, granted });
}

export async function handleWaffoPay(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  try {
    if (path === "/api/pay/status") return await handleStatus(request, env);
    if (path === "/api/pay/checkout") return await handleCheckout(request, env);
    if (path === "/api/pay/return") return await handleReturn(request, env);
    if (path === "/api/pay/plan") return await handlePlan(request, env);
    if (path === "/api/pay/portal") return await handlePortal(request, env);
    if (path === "/api/pay/webhook") return await handleWaffoWebhook(request, env);
    return json({ error: "not_found" }, 404);
  } catch (error) {
    console.error("waffo_api_error", path, String(error?.message || error).slice(0, 200));
    if (path === "/api/pay/checkout") {
      return json({ error: "checkout_unavailable", message: "We could not start checkout with our payment provider. Please try again shortly." }, 502);
    }
    if (wantsHtml(request)) {
      return new Response(null, { status: 302, headers: { Location: "/" } });
    }
    return json({ error: "internal_error" }, 500);
  }
}
