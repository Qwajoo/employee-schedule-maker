// First-party shipsite_events intake for the site's Worker only.
// Fixed project: prj_c2287521-ca4. Browser POSTs never write server-only rows.

const PROJECT_ID = "prj_c2287521-ca4";
const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

const SERVER_ONLY_EVENTS = new Set([
  "purchase", "refund", "paid_task", "checkout_started",
  "checkout_completed", "checkout_expired", "payment_failed",
  "trial_task",
]);

const NAME_RE = /^[a-z][a-z0-9_]{1,39}$/;
const VERSION_RE = /^ver_[A-Za-z0-9_.-]{1,124}$/;
const SAFE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,127}$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const VARIANT_RE = /^[A-Za-z0-9][A-Za-z0-9_.:,-]{0,79}$/;
const MOMENTS = new Set(["wait", "limit", "result", "export", "return", "page"]);
const PLACEMENT_RE = /^bl_[0-9a-f]{8}-[0-9a-f]{3}$/;

const BOOL_PROPS = new Set(["entrance", "retry", "returning", "sample", "demo"]);
const CODE_PROPS = new Set([
  "reason", "outcome", "next", "lane", "plan_id", "offer_id", "offer", "plan",
  "tier", "period", "provider", "where", "use", "source", "track", "sample_code",
]);
const NUMBER_PROPS = new Set([
  "ms", "dur_s", "kbps", "megapixels", "tempo_gap_pct", "key_dist_st", "count", "pages",
]);

const buckets = new Map();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function randomHex(bytes = 8) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

function configuredOrigins(env) {
  const out = new Set(["https://employeeschedulemaker.app"]);
  const add = (value) => {
    if (typeof value !== "string" || !value.trim() || value.includes("*")) return;
    try {
      const u = new URL(value.trim());
      if (u.protocol !== "https:") return;
      if (u.username || u.password) return;
      out.add(u.origin);
    } catch { /* ignore malformed configuration */ }
  };
  for (const key of ["NEXT_PUBLIC_SITE_URL", "SHIPSITE_SITE_ORIGIN", "SHIPSITE_CANONICAL_ORIGIN"]) add(env?.[key]);
  if (typeof env?.SHIPSITE_ALLOWED_ORIGINS === "string") {
    for (const entry of env.SHIPSITE_ALLOWED_ORIGINS.split(",")) add(entry);
  }
  return out;
}

function cleanOrigin(value, allowHttp = false) {
  if (typeof value !== "string" || !value.trim() || value.includes("*")) return null;
  try {
    const u = new URL(value.trim());
    if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) return null;
    if (u.protocol !== "https:" && !(allowHttp && u.protocol === "http:")) return null;
    return u.origin;
  } catch {
    return null;
  }
}

function sourceAllowed(request, env, probeSignal) {
  const reqUrl = new URL(request.url);
  const allowed = configuredOrigins(env);
  if (reqUrl.protocol === "https:") allowed.add(reqUrl.origin);
  else if (reqUrl.protocol === "http:") allowed.add(reqUrl.origin);
  const originHeader = request.headers.get("origin");
  if (originHeader !== null && originHeader !== "") {
    const origin = cleanOrigin(originHeader, reqUrl.protocol === "http:");
    return Boolean(origin && allowed.has(origin));
  }
  if ((request.headers.get("sec-fetch-site") || "").toLowerCase() === "cross-site") return false;
  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (allowed.has(refOrigin)) return true;
    } catch { /* fall through */ }
  }
  // Headerless server checks must identify themselves as probes.
  return probeSignal;
}

function privacyBlocked(request) {
  const h = request.headers;
  return h.get("dnt") === "1" || h.get("sec-gpc") === "1" ||
    h.get("x-shipsite-opt-out") === "1" || h.get("x-shipsite-consent") === "false";
}

function probeSignal(request, props) {
  const h = request.headers;
  if (h.get("x-shipsite-probe") === "1") return true;
  const qa = h.get("x-shipsite-qa-visit");
  if (qa !== null && qa !== "") return true;
  if (h.get("x-shipsite-automated") === "1") return true;
  return props?.probe === 1 || props?.probe === true || /^(1|true)$/i.test(String(props?.probe ?? ""));
}

function rateLimited(request) {
  const key = request.headers.get("x-shipsite-qa-visit") || request.headers.get("cf-connecting-ip") || "anonymous";
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.start >= 60_000) {
    bucket = { start: now, count: 0 };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (buckets.size > 5000) {
    for (const [k, b] of buckets) if (now - b.start >= 60_000) buckets.delete(k);
  }
  return bucket.count > 600;
}

// Only a deployment-bound env value counts; request claims, CF_VERSION_METADATA and
// SHIPSITE_VERSION_ID fallbacks are never trusted.
export function serverEventVersion(env) {
  const raw = typeof env?.SHIPSITE_EVENT_VERSION === "string" ? env.SHIPSITE_EVENT_VERSION.trim() : "";
  if (!raw) return "";
  if (env?.SHIPSITE_EVENT_VERSION_VERIFIED === "false") return "";
  const boundBuild = [env?.SHIPSITE_BUILD_VERSION, env?.NEXT_PUBLIC_SHIPSITE_VERSION_ID]
    .find((v) => typeof v === "string" && v.trim());
  if (boundBuild && boundBuild.trim() !== raw) return "";
  if (VERSION_RE.test(raw)) return raw;
  if (env?.SHIPSITE_EVENT_VERSION_VERIFIED === "true" && SAFE_VERSION_RE.test(raw)) return raw;
  if (typeof env?.SHIPSITE_DEPLOY_VERSION === "string" && env.SHIPSITE_DEPLOY_VERSION.trim() === raw) return raw;
  return "";
}

function trustedCommitSha(env) {
  for (const key of ["SHIPSITE_DEPLOY_COMMIT_SHA", "SHIPSITE_DEPLOY_COMMIT", "SHIPSITE_BUILD_COMMIT_SHA"]) {
    const value = env?.[key];
    if (typeof value === "string" && COMMIT_RE.test(value.trim())) return value.trim();
  }
  return "";
}

function withBuildMarker(target, env) {
  delete target.site_version_id;
  delete target.site_commit_sha;
  const version = serverEventVersion(env);
  if (version) target.site_version_id = version;
  else {
    const sha = trustedCommitSha(env);
    if (sha) target.site_commit_sha = sha;
  }
  return target;
}

function safeString(value) {
  if (typeof value !== "string" || !value || value.length > 100) return false;
  if (/[\u0000-\u001f\u007f<>@?#]/.test(value) || value.includes("://") || value.includes("\\")) return false;
  return true;
}

function validPath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\u0000-\u001f\\]/.test(value)) return "/";
  try {
    const u = new URL(value, "https://first-party.invalid");
    return u.pathname.slice(0, 200) || "/";
  } catch {
    return "/";
  }
}

function browserProps(name, input, isProbe) {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const out = {};
  for (const key of BOOL_PROPS) if (typeof raw[key] === "boolean") out[key] = raw[key];
  for (const key of CODE_PROPS) {
    if (!safeString(raw[key])) continue;
    const value = String(raw[key]);
    if (key === "source" || key === "plan_id" || key === "offer_id" || key === "offer") {
      if (TAG_RE.test(value)) out[key] = value;
    } else if (CODE_RE.test(value)) out[key] = value;
  }
  if (typeof raw.format === "string" && /^[a-z0-9][a-z0-9_.-]{0,19}$/i.test(raw.format)) out.format = raw.format;
  if (typeof raw.fmt === "string" && /^[a-z0-9+]{1,40}$/.test(raw.fmt)) out.fmt = raw.fmt;
  if (typeof raw.variant === "string" && VARIANT_RE.test(raw.variant)) out.variant = raw.variant;
  if (typeof raw.moment === "string" && MOMENTS.has(raw.moment)) out.moment = raw.moment;
  for (const key of NUMBER_PROPS) {
    const n = Number(raw[key]);
    if (raw[key] !== null && raw[key] !== "" && Number.isFinite(n) && Math.abs(n) <= 1e12) out[key] = n;
  }
  if (isProbe) out.probe = 1;

  // Marketing tags are entrance-only, short and host/code shaped, never URLs or query strings.
  if (name === "page_view" && out.entrance === true) {
    for (const key of ["utm_source", "utm_medium", "utm_campaign"]) {
      const value = raw[key];
      if (typeof value === "string" && value.length <= 80 && TAG_RE.test(value)) out[key] = value.toLowerCase();
    }
    if (typeof raw.utm_content === "string" && PLACEMENT_RE.test(raw.utm_content)) out.utm_content = raw.utm_content;
    if (typeof raw.referrer === "string" && raw.referrer.length <= 253 &&
        /^[a-z0-9](?:[a-z0-9-]{0,62}\.)*[a-z0-9-]{1,63}$/i.test(raw.referrer)) {
      out.referrer = raw.referrer.toLowerCase();
    }
  }
  return out;
}

function serverProps(input) {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const out = {};
  const scalarKeys = [
    "provider", "order_id", "tier", "plan", "plan_id", "offer_id", "variant", "moment",
    "reason", "delivery", "task_id", "state", "debit_id",
  ];
  for (const key of scalarKeys) {
    if (typeof raw[key] === "string" && raw[key].length <= 128 &&
        /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(raw[key]) && !raw[key].includes("://")) out[key] = raw[key];
  }
  for (const key of ["amount_usd", "cost_micros"]) {
    if (typeof raw[key] === "number" && Number.isFinite(raw[key])) out[key] = raw[key];
  }
  if (raw.test === true) out.test = true;
  if (raw.probe === 1 || raw.probe === true) out.probe = 1;
  if (raw.moment && !MOMENTS.has(raw.moment)) delete out.moment;
  return out;
}

function insertEvent(db, { id, name, path, props, occurredAt, sid, probe, nowMs }) {
  return db.prepare(
    "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid, probe, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, name, path, JSON.stringify(props), occurredAt, sid, probe, nowMs);
}

export async function recordServerSiteEvent(env, name, props = {}, options = {}) {
  if (!env?.DB) throw new Error("storage_unavailable");
  if (!SERVER_ONLY_EVENTS.has(name) || name === "trial_task") throw new Error("not_a_server_event");
  const nowMs = Date.now();
  const merged = withBuildMarker(serverProps(props), env);
  const probe = options.probe === true || merged.probe === 1 ? 1 : 0;
  if (probe) merged.probe = 1; else delete merged.probe;
  const id = "evs_" + randomHex(8);
  await insertEvent(env.DB, {
    id,
    name,
    path: typeof options.path === "string" ? validPath(options.path) : "",
    props: merged,
    occurredAt: new Date(nowMs).toISOString(),
    sid: null,
    probe,
    nowMs,
  }).run();
  return id;
}

export async function handleSiteEvents(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env?.DB) return json({ error: "storage_unavailable" }, 503);
  const project = env.SHIPSITE_PROJECT_ID;
  if (project !== undefined && project !== "" && project !== PROJECT_ID) {
    return json({ error: "project_mismatch" }, 403);
  }
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const items = Array.isArray(body) ? body : Array.isArray(body?.events) ? body.events : [body];
  if (!items.length || items.length > 50 || items.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
    return json({ error: "invalid_events" }, 400);
  }
  for (const item of items) {
    const name = typeof item.name === "string" ? item.name : "";
    if (!NAME_RE.test(name)) return json({ error: "invalid_event_name" }, 400);
    if (SERVER_ONLY_EVENTS.has(name)) return json({ error: "server_event_only", name }, 400);
  }
  if (privacyBlocked(request)) return json({ ok: true, stored: 0 }, 200);
  if (rateLimited(request)) return json({ error: "rate_limited" }, 429);

  const anyProbe = items.some((item) => probeSignal(request, item.props)) ||
    request.headers.get("x-shipsite-probe") === "1" || Boolean(request.headers.get("x-shipsite-qa-visit"));
  if (!sourceAllowed(request, env, anyProbe)) return json({ error: "forbidden_source" }, 403);

  const isPreview = String(env.SHIPSITE_ENVIRONMENT || "").toLowerCase() === "preview";
  if (isPreview) {
    for (const item of items) {
      if (!probeSignal(request, item.props)) return json({ error: "preview_synthetic_only" }, 403);
    }
  }

  const sessionMode = String(env.SHIPSITE_MEASUREMENT_MODE || "").toLowerCase() === "session";
  const consentHeader = request.headers.get("x-shipsite-consent") === "1";
  const nowMs = Date.now();
  const occurredAt = new Date(nowMs).toISOString();
  const rows = items.map((item) => {
    const isProbe = probeSignal(request, item.props) || request.headers.get("x-shipsite-probe") === "1" ||
      Boolean(request.headers.get("x-shipsite-qa-visit"));
    const props = withBuildMarker(browserProps(String(item.name), item.props, isProbe), env);
    const sid = sessionMode && consentHeader && typeof item.sid === "string" && /^[0-9a-f]{16}$/.test(item.sid)
      ? item.sid : null;
    return {
      id: "evt_" + randomHex(8),
      name: String(item.name),
      path: validPath(item.path),
      props,
      occurredAt,
      sid,
      probe: isProbe ? 1 : 0,
      nowMs,
    };
  });

  try {
    const stmts = rows.map((row) => insertEvent(env.DB, row));
    if (stmts.length === 1 || typeof env.DB.batch !== "function") {
      for (const stmt of stmts) await stmt.run();
    } else {
      await env.DB.batch(stmts);
    }
  } catch {
    return json({ error: "storage_failed" }, 500);
  }
  return json({ ok: true, stored: rows.length }, 200);
}
