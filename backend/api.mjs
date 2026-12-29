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
export async function handleEvents(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try { body = await request.json(); } catch { return new Response(null, { status: 204 }); }
  if (!env.DB) {
    // Never silently drop events: a 204 would hide a missing D1 binding.
    console.error("event-store-missing-binding: no D1 database bound (env.DB)");
    return json({ error: "storage_unavailable", detail: "Event storage is not available." }, 503);
  }
  try {
    const props = body?.props && typeof body.props === "object"
      ? JSON.stringify({ site_version_id: body.props.site_version_id ?? env.SHIPSITE_EVENT_VERSION ?? undefined, ...body.props })
      : null;
    await env.DB.prepare("INSERT INTO shipsite_events (name, path, props, created_at) VALUES (?, ?, ?, ?)")
      .bind(String(body?.name ?? "").slice(0, 64), String(body?.path ?? "").slice(0, 512), props, Date.now()).run();
  } catch (error) {
    console.error("event-store-failed:", error?.message ?? error);
  }
  return new Response(null, { status: 204 });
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
  // Selling paused: never leave a visitor who clicked a checkout link on raw JSON.
  // Redirect them to a human page; API callers still get the JSON error.
  if (request.method === "GET" || request.method === "HEAD") {
    return new Response(null, {
      status: 302,
      headers: { Location: new URL("/pricing/#plans", request.url).toString(), "Cache-Control": "no-store" },
    });
  }
  return json({ error: "selling_paused", detail: "Checkout is not open yet." }, 503);
}
