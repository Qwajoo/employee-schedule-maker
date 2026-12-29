// Employee Schedule Maker: fallback session routes served only when the
// platform auth module (lib/shipsite-auth.mjs) is unbound and returns null.
// Contract (owner-accounts.md / module header): sessions live in the site
// database table shipsite_sessions (id, token_hash = SHA-256 hex of the
// shipsite_session cookie token, user_sub, user_email, expires_at as an ISO
// time), so the site's own /api/auth/me and /api/auth/logout read it here.
//
// There is no direct Google OAuth flow on this site and none is added: when
// the platform bridge is not bound there is no configured provider, and
// /api/auth/google/start and /api/auth/google/callback answer "sign-in
// unavailable" (303 to / for a browser navigation, JSON 409 for fetch)
// instead of a dead link. A failed broker callback never creates a session.

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
}

export function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  return crypto.subtle.digest("SHA-256", bytes).then((digest) =>
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

function cookieValue(request, name) {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

const CLEAR_COOKIES = [
  "shipsite_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
  "shipsite_session_hint=; Path=/; Max-Age=0; Secure; SameSite=Lax",
];

// An existing database may hold the older layout (migrations/0001: no
// token_hash/user_sub, expires_at as epoch millis). The standard columns are
// added by migration 0003; ensureTable covers a fresh local database.
let tableReady = new WeakMap();
function ensureTable(db) {
  let pending = tableReady.get(db);
  if (!pending) {
    pending = db.prepare(`CREATE TABLE IF NOT EXISTS shipsite_sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL,
        user_sub TEXT NOT NULL,
        user_email TEXT,
        expires_at TEXT NOT NULL
      )`).run().catch((error) => { tableReady.delete(db); throw error; });
    tableReady.set(db, pending);
  }
  return pending;
}

function sessionExpired(row) {
  const raw = String(row.expires_at ?? "");
  if (/^\d+$/.test(raw)) return Number(raw) <= Date.now();
  const at = Date.parse(raw);
  return Number.isNaN(at) || at <= Date.now();
}

// GET /api/auth/me — {"signedIn":true,"user":{email,name,picture},"plan","subscription"} or 401 {"signedIn":false}.
export async function handleSessionMe(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  const token = cookieValue(request, "shipsite_session");
  if (!token) return json({ signedIn: false }, 401);
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  try {
    await ensureTable(env.DB);
    const tokenHash = await sha256Hex(token);
    const row = await env.DB
      .prepare("SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?")
      .bind(tokenHash).first();
    if (!row || sessionExpired(row)) return json({ signedIn: false }, 401);
    // Entitlements are written by backend/fulfillment.mjs on a verified
    // payment; without an active entitlement the account reads as free.
    let plan = "free";
    let subscription = false;
    try {
      const subject = row.user_sub || row.user_email;
      const entitlement = await env.DB
        .prepare("SELECT tier, subscription_id FROM shipsite_entitlements WHERE subject = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1")
        .bind(subject).first();
      if (entitlement) {
        plan = entitlement.tier;
        subscription = Boolean(entitlement.subscription_id);
      }
    } catch { /* no entitlement table yet: reads as free */ }
    const email = row.user_email ?? "";
    return json({
      signedIn: true,
      user: { email, name: email ? email.split("@")[0] : "", picture: "" },
      plan,
      subscription,
    });
  } catch (error) {
    console.error("session-me-failed:", error?.message ?? error);
    return json({ error: "storage_unavailable" }, 503);
  }
}

// GET/POST /api/auth/logout — delete the session row, clear both session
// cookies; 303 to / for a browser navigation, JSON for fetch.
export async function handleSessionLogout(request, env) {
  const navigate = (request.headers.get("sec-fetch-mode") ?? "").toLowerCase() === "navigate";
  const token = cookieValue(request, "shipsite_session");
  if (token && env.DB) {
    try {
      await ensureTable(env.DB);
      const tokenHash = await sha256Hex(token);
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(tokenHash).run();
    } catch (error) {
      console.error("session-logout-failed:", error?.message ?? error);
    }
  }
  const headers = CLEAR_COOKIES;
  if (navigate) return new Response(null, { status: 303, headers: { Location: "/", "Cache-Control": "no-store", ...Object.fromEntries(headers.map((h) => ["Set-Cookie", h])) } });
  const outHeaders = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const h of headers) outHeaders.append("Set-Cookie", h);
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: outHeaders });
}

// GET /api/auth/config — no provider is configured on this site until the
// platform binds the bridge pair; answer honestly instead of advertising one.
export async function handleAuthConfig() {
  return json({ available: false, providers: { google: false }, reason: "signin_unavailable" });
}

// GET /api/auth/google/start and /api/auth/google/callback with no configured
// provider: sign-in unavailable (browser 303 to /, JSON 409), never a dead
// link and never a session.
function signinUnavailable(request) {
  const navigate = (request.headers.get("sec-fetch-mode") ?? "").toLowerCase() === "navigate";
  if (navigate) return new Response(null, { status: 303, headers: { Location: "/", "Cache-Control": "no-store" } });
  return json({ error: "signin_unavailable", detail: "Sign-in is not available on this site yet." }, 409);
}

export function handleGoogleStart(request) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  return signinUnavailable(request);
}

export function handleGoogleCallback(request) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  return signinUnavailable(request);
}

// Dispatch for /api/auth/* when the platform module returned null.
export async function handleAuthFallback(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/auth/me" || pathname === "/api/auth/me/") return handleSessionMe(request, env);
  if (pathname === "/api/auth/logout" || pathname === "/api/auth/logout/") return handleSessionLogout(request, env);
  if (pathname === "/api/auth/config" || pathname === "/api/auth/config/") return handleAuthConfig();
  if (pathname === "/api/auth/google/start" || pathname === "/api/auth/google/start/") return handleGoogleStart(request);
  if (pathname === "/api/auth/google/callback" || pathname === "/api/auth/google/callback/") return handleGoogleCallback(request);
  return json({ error: "not_found" }, 404);
}
