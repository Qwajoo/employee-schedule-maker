// Employee Schedule Maker: the site's own API routes.
// Contact storage and first-party events need the site's D1 database (env.DB).
// Payments: the owner's Waffo account (backend/payments-waffo.mjs serves every
// /api/pay route when the keys and product ids are bound). The tool itself
// never calls these: scheduling is deterministic and runs entirely in the
// browser.

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

import { handleWaffoPay } from "./payments-waffo.mjs";
import { handleSiteEvents, recordServerSiteEvent } from "./site-events.mjs";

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

// Browser funnel intake and Worker-only server events live in
// backend/site-events.mjs so the route and delegated writers share one policy.
export function recordServerEvent(env, name, props = {}, options = {}) {
  return recordServerSiteEvent(env, name, props, options);
}

export function handleEvents(request, env) {
  return handleSiteEvents(request, env);
}

// Free tier limits (site fact table): 5 staff, 1 week, watermarked preview.
// Pro: up to 50+ staff, multi-week/rolling year, clean HD print PDF,
// Excel/CSV/.ics exports, full hours + overtime labour cost report.
// $9/mo or $90/yr, no trial. Checkout is served by backend/payments-waffo.mjs
// and opens only when the Waffo keys and both product ids are bound.
export const PLAN_CATALOG = {
  free: { tier: "free", maxStaff: 5, maxWeeks: 1, watermark: true, exports: ["pdf"], price: null },
  pro: { tier: "pro", maxStaff: 50, maxWeeks: 52, watermark: false, exports: ["pdf", "xlsx", "csv", "ics"], price: { monthly: 9, yearly: 90, currency: "USD" } },
};

export function sellingEnabled(env) {
  return String(env.SHIPSITE_PUBLIC_SALES_ALLOWED ?? "false") === "true";
}

// Real Waffo payment handlers live in backend/payments-waffo.mjs; this entry
// point keeps the worker dispatch shape unchanged.
export async function handlePay(request, env) {
  return handleWaffoPay(request, env);
}
