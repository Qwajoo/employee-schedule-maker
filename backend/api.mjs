// Employee Schedule Maker: the site's own API routes.
// Contact storage and first-party events need the site's D1 database (env.DB).
// Payments: the owner's Waffo account. Selling is paused while the store
// review is open (site-config publicSalesAllowed = false), so the paid
// routes answer 503 with an honest code and no checkout exists anywhere in
// the UI. The tool itself never calls any of these: scheduling is
// deterministic and runs entirely in the browser.

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function validEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim()) && value.length <= 254;
}

async function rateLimited(db, key, limit, windowMs) {
  const now = Date.now();
  await db.prepare(
    `INSERT INTO shipsite_rate_limits (key, count, window_start) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start + ? < ? THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start + ? < ? THEN ? ELSE window_start END
     WHERE true`
  ).bind(key, now, windowMs, now, windowMs, now, now).run();
  const row = await db.prepare("SELECT count FROM shipsite_rate_limits WHERE key = ?").bind(key).run();
  return (row?.results?.[0]?.count ?? 1) > limit;
}

export async function handleContact(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env.DB) return json({ error: "storage_unavailable", detail: "The message inbox is being set up. Please try again soon." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const email = String(body?.email ?? "").trim();
  const message = String(body?.message ?? "").trim();
  if (!validEmail(email)) return json({ error: "invalid_email", detail: "Enter a valid email so we can reply." }, 400);
  if (!message || message.length > 5000) return json({ error: "invalid_message", detail: "Write a message between 1 and 5000 characters." }, 400);
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  try {
    if (await rateLimited(env.DB, `contact:${ip}`, 5, 3600_000)) {
      return json({ error: "rate_limited", detail: "Too many messages from this address this hour. Please try again later." }, 429);
    }
    const id = "msg_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
    const path = new URL(request.url).pathname;
    const extra = {};
    if (body && typeof body === "object") {
      for (const [key, value] of Object.entries(body)) {
        if (!["name", "email", "message"].includes(key)) extra[key] = value;
      }
    }
    const payload = JSON.stringify({
      ...extra,
      name: String(body?.name ?? "").trim().slice(0, 200),
      email,
      message,
    });
    const createdAt = new Date().toISOString();
    const result = await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?, ?, ?, ?)")
      .bind(id, path, payload, createdAt).run();
    const stored = await env.DB.prepare("SELECT id FROM shipsite_contact_messages WHERE id = ?").bind(id).first();
    if (!stored || result?.meta?.changes !== 1) {
      console.error("contact-store-unverified:", id, JSON.stringify(result?.meta ?? null));
      return json({ error: "storage_failed", detail: "Sorry, the message could not be saved. Please try again." }, 500);
    }
    return json({ ok: true, stored: true });
  } catch (error) {
    console.error("contact-store-failed:", error?.message ?? error);
    return json({ error: "storage_failed", detail: "Sorry, the message could not be saved. Please try again." }, 500);
  }
}

// First-party funnel events from the measurement kit (components/SiteEvents.tsx).
// Aggregate mode (no sid) carries no identifiers; never store sid or attempt ids.
// Server-only event names are refused with 400 so the page can never write them.
const SERVER_ONLY_EVENTS = new Set([
  "purchase", "refund", "paid_task", "checkout_started", "checkout_completed",
  "checkout_expired", "payment_failed", "checkout_error",
]);
const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const PROP_KEY = /^[a-z][a-z0-9_]{0,39}$/;

export async function handleEvents(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_body" }, 400);
  const name = typeof body.name === "string" ? body.name : "";
  if (!EVENT_NAME.test(name)) return json({ error: "invalid_event_name" }, 400);
  if (SERVER_ONLY_EVENTS.has(name)) return json({ error: "reserved_event_name" }, 400);
  if (!env.DB) {
    // Never acknowledge an event that was not written: without the site's own
    // D1 binding the writer has no storage, so it answers with a failure.
    console.error("event-store-missing-binding: no D1 database bound (env.DB)");
    return json({ error: "storage_not_configured", detail: "Event storage is not configured yet." }, 503);
  }
  const path = typeof body.path === "string" && body.path.length <= 512 ? body.path : "/";
  // Session mode only: a 16-hex visit id. Aggregate mode never carries one.
  const sid = typeof body.sid === "string" && /^[0-9a-f]{16}$/.test(body.sid) ? body.sid : null;
  let props = null;
  if (body.props && typeof body.props === "object" && !Array.isArray(body.props)) {
    const clean = {};
    for (const [key, value] of Object.entries(body.props)) {
      if (!PROP_KEY.test(key)) continue;
      // Aggregate mode never keeps attempt ids or a checkout reference.
      if (!sid && (key === "attempt_id" || key === "ref" || key === "sfr" || key === "checkout_ref")) continue;
      if (typeof value === "string") clean[key] = value.slice(0, 200);
      else if (typeof value === "number" || typeof value === "boolean") clean[key] = value;
    }
    const version = body.props.site_version_id ?? env.SHIPSITE_EVENT_VERSION;
    if (version !== undefined && version !== null) clean.site_version_id = String(version).slice(0, 100);
    props = JSON.stringify(clean);
  }
  const id = "evt_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  const now = Date.now();
  try {
    const result = await env.DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, sid, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, name, path, props, sid, new Date(now).toISOString(), now).run();
    const stored = await env.DB.prepare("SELECT id FROM shipsite_events WHERE id = ?").bind(id).first();
    if (!stored || result?.meta?.changes !== 1) {
      console.error("event-store-unverified:", id, JSON.stringify(result?.meta ?? null));
      return json({ error: "storage_failed" }, 500);
    }
  } catch (error) {
    const message = String(error?.message ?? error);
    if (/no such table|does not exist|not migrated|no such column/i.test(message)) {
      // A bound database without the events schema is still missing storage:
      // never acknowledge the event; report that storage is not configured.
      console.error("event-store-not-configured:", message);
      return json({ error: "storage_not_configured", detail: "Event storage is not configured yet." }, 503);
    }
    console.error("event-store-failed:", message);
    return json({ error: "storage_failed" }, 500);
  }
  return new Response(null, { status: 204 });
}

// Free tier limits (site fact table): 5 staff, 1 week, watermarked preview.
// Pro: up to 50+ staff, multi-week/rolling year, clean HD print PDF,
// Excel/CSV/.ics exports, full hours + overtime labour cost report.
// $9/mo or $69/yr, no trial. Selling paused until checkout goes live.
export const PLAN_CATALOG = {
  free: { tier: "free", maxStaff: 5, maxWeeks: 1, watermark: true, exports: ["pdf"], price: null },
  pro: { tier: "pro", maxStaff: 50, maxWeeks: 52, watermark: false, exports: ["pdf", "xlsx", "csv", "ics"], price: { monthly: 9, yearly: 69, currency: "USD" } },
};

export function sellingEnabled(env) {
  return String(env.SHIPSITE_PUBLIC_SALES_ALLOWED ?? "false") === "true";
}

export async function handlePay(request, env) {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/pay\/?/, "");
  if (request.method === "GET" && route === "plan") {
    return json({
      selling: sellingEnabled(env),
      tiers: { free: PLAN_CATALOG.free, pro: { ...PLAN_CATALOG.pro, available: false } },
      notice: sellingEnabled(env) ? null : "Pro checkout is in preparation; no charge occurs before it opens.",
    });
  }
  const keysBound = Boolean(env.PAYMENT_MERCHANT_ID || env.PAYMENT_TEST_MERCHANT_ID);
  if (!keysBound) return json({ error: "payment_not_connected", detail: "Checkout is not connected yet." }, 503);
  if (!sellingEnabled(env)) {
    return json({ error: "selling_paused", detail: "Pro checkout is in preparation; no charge occurs before it opens." }, 503);
  }
  // Selling paused: the live Waffo checkout/return/webhook/portal handlers
  // are implemented when the owner enables sales (SHIPSITE_PUBLIC_SALES_ALLOWED=true)
  // and the store and webhook are registered at go-live.
  return json({ error: "selling_paused", detail: "Checkout is not open yet." }, 503);
}
