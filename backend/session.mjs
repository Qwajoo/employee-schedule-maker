// Fallback session routes for /api/auth/me and /api/auth/logout.
// They run only when handleShipsiteAuth (lib/shipsite-auth.mjs) returned null,
// i.e. while no bridge sign-in pair is bound for this site. The rows they read
// are the same shipsite_sessions rows the auth module writes when it IS bound,
// so sessions created before a bind/unbind stay valid (repair spec, item 2).
import { json } from "./api.mjs";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

function cookieValue(request, name) {
  const header = request.headers.get("Cookie");
  if (!header) return "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const CLEAR_COOKIES = [
  "shipsite_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
  "shipsite_session_hint=; Path=/; Max-Age=0; Secure; SameSite=Lax",
].join(", ");

export async function handleSessionFallback(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname !== "/api/auth/me" && pathname !== "/api/auth/logout") return null;

  // Browser navigation logs out with a redirect; fetch (the account widget)
  // gets JSON. Both clear the same cookies.
  const isBrowserNav = request.headers.get("sec-fetch-mode") === "navigate" ||
    (request.headers.get("accept") ?? "").includes("text/html");

  if (pathname === "/api/auth/logout") {
    const token = cookieValue(request, "shipsite_session");
    if (token && env.DB) {
      try {
        const hash = await sha256Hex(token);
        await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(hash).run();
      } catch (error) {
        console.error("session-logout-failed:", error?.message ?? error);
      }
    }
    return new Response(isBrowserNav ? null : JSON.stringify({ signedIn: false }), {
      status: isBrowserNav ? 303 : 200,
      headers: {
        ...(isBrowserNav ? { Location: "/" } : JSON_HEADERS),
        "Set-Cookie": CLEAR_COOKIES,
        "Cache-Control": "no-store",
      },
    });
  }

  // GET /api/auth/me
  const token = cookieValue(request, "shipsite_session");
  if (!token) return json({ signedIn: false }, 401);
  if (!env.DB) return json({ signedIn: false }, 401);
  try {
    const hash = await sha256Hex(token);
    const row = await env.DB.prepare("SELECT token_hash, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?")
      .bind(hash).first();
    const rawExpires = row?.expires_at;
    const expiresMs = typeof rawExpires === "number" ? rawExpires : rawExpires ? Date.parse(String(rawExpires)) : NaN;
    if (!row || !Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
      if (row) await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(hash).run();
      return json({ signedIn: false }, 401);
    }
    const email = String(row.user_email ?? "");
    return json({
      signedIn: true,
      user: { email, name: email, picture: "" },
      plan: "free",
      subscription: false,
    });
  } catch (error) {
    console.error("session-me-failed:", error?.message ?? error);
    return json({ signedIn: false }, 401);
  }
}
