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

// First-party funnel events from components/SiteEvents.tsx. Aggregate mode
// (empty sid) carries no identifiers; never store sid or attempt ids.
// Server-only names are written straight into D1 by the Worker (with evs_ + 16 hex ids),
// never accepted from a page POST to /api/_site/events.
const SERVER_ONLY_EVENTS = new Set([
  "purchase", "refund", "paid_task", "checkout_started",
  "checkout_completed", "checkout_expired", "payment_failed",
]);

function eventServerVersion(env) {
  return String(env.SHIPSITE_EVENT_VERSION || env.SHIPSITE_VERSION_ID || "");
}

// Measurement mode defaults to privacy-preserving aggregate (lib/site-config.json
// runtimePrivacy.analytics = "aggregate"): no sid is persisted and attempt ids are
// dropped. Only an explicit "visitor" mode stores a pseudonymous sid.
function isAggregateMode(env) {
  const configured = String(
    env.SHIPSITE_MEASUREMENT_MODE || env.SHIPSITE_ANALYTICS_MODE || "aggregate"
  ).toLowerCase();
  return configured !== "visitor";
}

// Direct D1 write for the Worker's own verified server events (checkout/purchase/refund).
export async function recordServerEvent(env, name, props = {}) {
  if (!env.DB) throw new Error("storage_unavailable");
  if (!SERVER_ONLY_EVENTS.has(name)) throw new Error("not_a_server_event");
  const hex = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  const id = "evs_" + hex;
  const merged = { ...props };
  const ver = eventServerVersion(env);
  if (ver) merged.site_version_id = ver;
  const now = new Date();
  await env.DB.prepare(
    "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid, probe, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, name, "", JSON.stringify(merged), now.toISOString(), null, 0, now.getTime()).run();
  return id;
}

export async function handleEvents(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const items = Array.isArray(body) ? body : Array.isArray(body?.events) ? body.events : [body];
  if (items.length === 0 || items.length > 50) return json({ error: "invalid_events" }, 400);
  for (const item of items) {
    const name = String(item?.name ?? "");
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(name)) return json({ error: "invalid_event_name" }, 400);
    if (SERVER_ONLY_EVENTS.has(name)) return json({ error: "server_event_only", name }, 400);
  }
  const aggregate = isAggregateMode(env);
  try {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const stmts = items.map((item) => {
      const props = item.props && typeof item.props === "object" && !Array.isArray(item.props) ? { ...item.props } : {};
      if (aggregate) {
        delete props.sid;
        delete props.attempt_id;
      }
      if (props.probe === undefined && item.probe !== undefined) props.probe = item.probe;
      const probe = props.probe ? 1 : 0;
      const sid = aggregate ? null : (typeof item.sid === "string" && item.sid ? item.sid.slice(0, 128) : null);
      let occurredAt = nowIso;
      if (typeof item.occurred_at === "string" && !Number.isNaN(Date.parse(item.occurred_at))) occurredAt = new Date(item.occurred_at).toISOString();
      else if (typeof item.ts === "number" && Number.isFinite(item.ts)) occurredAt = new Date(item.ts).toISOString();
      const id = "evt_" + crypto.randomUUID();
      const path = typeof item.path === "string" ? item.path.slice(0, 512) : "";
      return env.DB.prepare(
        "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid, probe, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(id, String(item.name).slice(0, 64), path, JSON.stringify(props), occurredAt, sid, probe, nowMs);
    });
    if (stmts.length === 1) await stmts[0].run();
    else await env.DB.batch(stmts);
  } catch (error) {
    return json({ error: "storage_failed", detail: String(error?.message ?? error) }, 500);
  }
  return json({ ok: true, stored: items.length }, 200);
}

// Free tier limits (site fact table): 5 staff, 1 week, watermarked preview.
// Pro: up to 50+ staff, multi-week/rolling year, clean HD print PDF,
// Excel/CSV/.ics exports, full hours + overtime labour cost report.
// $9/mo or $90/yr, no trial. Selling paused until checkout goes live.
export const PLAN_CATALOG = {
  free: { tier: "free", maxStaff: 5, maxWeeks: 1, watermark: true, exports: ["pdf"], price: null },
  pro: { tier: "pro", maxStaff: 50, maxWeeks: 52, watermark: false, exports: ["pdf", "xlsx", "csv", "ics"], price: { monthly: 9, yearly: 90, currency: "USD" } },
};

export function sellingEnabled(env) {
  return String(env.SHIPSITE_PUBLIC_SALES_ALLOWED ?? "false") === "true";
}

function isBrowserNavigation(request) {
  const secFetchMode = (request.headers.get("sec-fetch-mode") || "").toLowerCase();
  const accept = (request.headers.get("accept") || "").toLowerCase();
  return secFetchMode === "navigate" || accept.includes("text/html");
}

function checkoutPausedResponse(request, error, detail) {
  if (isBrowserNavigation(request)) {
    return new Response(null, {
      status: 303,
      headers: {
        Location: "/pricing/?checkout=coming-soon",
        "Cache-Control": "no-store",
      },
    });
  }
  return json({ error, detail }, 503);
}

export async function handlePay(request, env = {}) {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/pay\/?/, "").replace(/\/$/, "");
  const selling = sellingEnabled(env);

  if (route === "plan" || route === "plan/") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "method_not_allowed" }, 405);
    }
    return json({
      provider: "waffo",
      selling,
      tiers: {
        free: { ...PLAN_CATALOG.free, available: true },
        pro: { ...PLAN_CATALOG.pro, available: selling },
        "pro-annual": { ...PLAN_CATALOG.pro, period: "yearly", available: selling },
      },
      quotas: {
        free: { maxStaff: PLAN_CATALOG.free.maxStaff, maxWeeks: PLAN_CATALOG.free.maxWeeks },
        pro: { maxStaff: PLAN_CATALOG.pro.maxStaff, maxWeeks: PLAN_CATALOG.pro.maxWeeks },
      },
      notice: selling ? null : "Pro checkout is in preparation; no charge occurs before it opens.",
    });
  }

  if (route === "status") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "method_not_allowed" }, 405);
    }
    const mode = env.SHIPSITE_ENVIRONMENT === "production" ? "live" : "test";
    const keysBound = Boolean(env.PAYMENT_TEST_MERCHANT_ID || env.PAYMENT_MERCHANT_ID)
      && Boolean(env.PAYMENT_TEST_PRIVATE_KEY || env.PAYMENT_PRIVATE_KEY);
    return json({
      provider: "waffo",
      mode,
      project: env.SHIPSITE_PROJECT_ID || null,
      keysBound,
      selling,
      storeIdConfigured: Boolean(env.WAFFO_STORE_ID),
      products: {
        pro: env.WAFFO_PRODUCT_PRO || null,
        proAnnual: env.WAFFO_PRODUCT_PRO_ANNUAL || null,
      },
    });
  }

  // Waffo checkout is not open while merchant review is pending. Never send a
  // visitor to a raw JSON error or to an external payment page while paused:
  // browser navigations land back on /pricing/, page fetches keep JSON 503.
  const keysBound = Boolean(env.PAYMENT_MERCHANT_ID || env.PAYMENT_TEST_MERCHANT_ID);
  if (!selling) {
    return checkoutPausedResponse(request, "selling_paused", "Pro checkout is in preparation; no charge occurs before it opens.");
  }
  if (!keysBound) {
    return checkoutPausedResponse(request, "payment_not_connected", "Checkout is not connected yet.");
  }
  return checkoutPausedResponse(request, "checkout_unavailable", "Checkout is not open yet.");
}
