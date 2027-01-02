import assert from "node:assert/strict";
import worker from "../worker.mjs";
import { recordServerSiteEvent } from "../backend/site-events.mjs";

class MockD1 {
  constructor() {
    this.events = [];
  }
  prepare(sql) {
    const db = this;
    return {
      bind(...args) {
        return {
          async run() {
            if (/INSERT INTO shipsite_events/i.test(sql)) {
              const [id, name, path, props, occurred_at, sid, probe, created_at] = args;
              if (db.events.some((r) => r.id === id)) throw new Error("unique constraint");
              db.events.push({ id, name, path, props: JSON.parse(props), occurred_at, sid, probe, created_at });
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
          async first() { return null; },
          async all() { return { results: [] }; },
        };
      },
    };
  }
  async batch(stmts) {
    for (const stmt of stmts) await stmt.run();
    return [];
  }
}

const PREVIEW_ORIGIN = "https://preview-employeeschedulemaker.shipsite-preview.dev";
const PROD_ORIGIN = "https://employeeschedulemaker.app";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

function makeEnv(overrides = {}) {
  const DB = new MockD1();
  let assetCalls = 0;
  const env = {
    DB,
    SHIPSITE_PROJECT_ID: "prj_c2287521-ca4",
    SHIPSITE_ENVIRONMENT: "production",
    NEXT_PUBLIC_SITE_URL: PROD_ORIGIN,
    ASSETS: {
      fetch: async () => {
        assetCalls += 1;
        return new Response("asset fallback");
      },
    },
    ...overrides,
  };
  return { env, DB, assetCount: () => assetCalls };
}

async function post(env, body, { origin = PROD_ORIGIN, headers = {}, path = "/api/_site/events" } = {}) {
  const h = { "content-type": "application/json", ...headers };
  if (origin !== null) h.origin = origin;
  return worker.fetch(new Request(`${PROD_ORIGIN}${path}`, { method: "POST", headers: h, body: JSON.stringify(body) }), env, {});
}

// 1. Same-origin page_view probe on an explicit hosted preview origin saves probe=1 and verified version.
{
  const { env, DB, assetCount } = makeEnv({
    SHIPSITE_ENVIRONMENT: "preview",
    NEXT_PUBLIC_SITE_URL: PREVIEW_ORIGIN,
    SHIPSITE_EVENT_VERSION: "ver_deploy_100",
    SHIPSITE_BUILD_VERSION: "ver_deploy_100",
    CF_VERSION_METADATA: { id: "cloudflare-untrusted-id" },
  });
  const res = await post(env, {
    name: "page_view",
    path: "/pricing/?utm_source=chatgpt.com&secret=raw-query#fragment",
    sid: "0123456789abcdef",
    occurred_at: "2001-01-01T00:00:00.000Z",
    props: {
      entrance: true,
      utm_source: "ChatGPT.com",
      utm_content: "bl_01234567-89a",
      referrer: "chatgpt.com",
      site_version_id: "ver_forged_browser",
      site_commit_sha: "ffffffffffffffffffffffffffffffffffffffff",
      email: "person@example.com",
      raw_url: "https://employeeschedulemaker.app/pricing/?token=x",
      attempt_id: "attempt-1",
    },
  }, { origin: PREVIEW_ORIGIN, headers: { "x-shipsite-probe": "1" } });
  assert.equal(res.status, 200);
  assert.equal(assetCount(), 0, "events route must run before static asset fallback");
  assert.equal(DB.events.length, 1);
  const row = DB.events[0];
  assert.match(row.id, /^evt_[0-9a-f]{16}$/);
  assert.equal(row.probe, 1);
  assert.equal(row.props.probe, 1);
  assert.equal(row.props.site_version_id, "ver_deploy_100");
  assert.equal(row.props.site_commit_sha, undefined);
  assert.equal(row.props.utm_source, "chatgpt.com");
  assert.equal(row.props.utm_content, "bl_01234567-89a");
  assert.equal(row.props.referrer, "chatgpt.com");
  assert.equal(row.path, "/pricing/");
  assert.equal(row.sid, null);
  assert.notEqual(row.occurred_at, "2001-01-01T00:00:00.000Z");
  for (const key of ["email", "raw_url", "attempt_id"]) assert.equal(row.props[key], undefined);
}

// 2. Version priority: verified version, then trusted deploy commit, then omission.
{
  const { env, DB } = makeEnv({ SHIPSITE_DEPLOY_COMMIT_SHA: COMMIT, CF_VERSION_METADATA: { id: "ver_fake_cf" } });
  assert.equal((await post(env, { name: "page_view", path: "/", props: {} }, { headers: { "x-shipsite-probe": "1" } })).status, 200);
  assert.equal(DB.events[0].props.site_commit_sha, COMMIT);
  assert.equal(DB.events[0].props.site_version_id, undefined);

  env.SHIPSITE_EVENT_VERSION = "ver_real_build";
  assert.equal((await post(env, { name: "task_start", path: "/", props: { site_version_id: "ver_spoof" } }, { headers: { "x-shipsite-probe": "1" } })).status, 200);
  assert.equal(DB.events[1].props.site_version_id, "ver_real_build");
  assert.equal(DB.events[1].props.site_commit_sha, undefined);

  env.SHIPSITE_BUILD_VERSION = "ver_other_build";
  assert.equal((await post(env, { name: "task_start", path: "/", props: {} }, { headers: { "x-shipsite-probe": "1" } })).status, 200);
  assert.equal(DB.events[2].props.site_version_id, undefined, "mismatched env version is not deployment-verified");
  assert.equal(DB.events[2].props.site_commit_sha, COMMIT);

  const bare = makeEnv({ CF_VERSION_METADATA: { id: "ver_fake_cf" } });
  await post(bare.env, { name: "page_view", path: "/", props: { site_version_id: "ver_browser", site_commit_sha: COMMIT } }, { headers: { "x-shipsite-probe": "1" } });
  assert.equal(bare.DB.events[0].props.site_version_id, undefined);
  assert.equal(bare.DB.events[0].props.site_commit_sha, undefined);
}

// 3. Browser server-only names (including trial_task and checkout_started) get 400 and store nothing, even in batches.
{
  const { env, DB } = makeEnv({ SHIPSITE_EVENT_VERSION: "ver_deploy_100" });
  for (const name of ["trial_task", "checkout_started", "checkout_completed", "purchase", "refund", "paid_task"]) {
    const res = await post(env, { name, path: "/", props: { site_version_id: "ver_spoof", plan: "pro" } });
    assert.equal(res.status, 400, name);
  }
  const batch = await post(env, { events: [
    { name: "page_view", path: "/", props: {} },
    { name: "checkout_started", path: "/", props: {} },
  ] });
  assert.equal(batch.status, 400);
  assert.equal(DB.events.length, 0);
}

// 4. Source isolation, wildcard refusal, non-synthetic preview refusal and privacy opt-outs.
{
  const { env, DB } = makeEnv({
    SHIPSITE_ENVIRONMENT: "preview",
    NEXT_PUBLIC_SITE_URL: PREVIEW_ORIGIN,
    SHIPSITE_ALLOWED_ORIGINS: "*, https://allowed.shipsite-preview.dev",
  });
  assert.equal((await post(env, { name: "page_view", props: { probe: 1 } }, { origin: "https://evil.example", headers: { "x-shipsite-probe": "1" } })).status, 403);
  assert.equal((await post(env, { name: "page_view", props: { probe: 1 } }, { origin: "*", headers: { "x-shipsite-probe": "1" } })).status, 403);
  assert.equal((await post(env, { name: "page_view", props: {} }, { origin: PREVIEW_ORIGIN })).status, 403, "non-synthetic preview traffic is refused");
  assert.equal(DB.events.length, 0);

  const prod = makeEnv();
  for (const headers of [{ dnt: "1" }, { "sec-gpc": "1" }, { "x-shipsite-opt-out": "1" }, { "x-shipsite-consent": "false" }]) {
    const res = await post(prod.env, { name: "page_view", path: "/", props: {} }, { headers });
    assert.equal(res.status, 200);
  }
  assert.equal(prod.DB.events.length, 0, "DNT/GPC/opt-out events are never stored");

  const cross = makeEnv({ SHIPSITE_PROJECT_ID: "prj_other" });
  assert.equal((await post(cross.env, { name: "page_view", path: "/", props: {} }, { headers: { "x-shipsite-probe": "1" } })).status, 403);
  assert.equal(cross.DB.events.length, 0);
}

// 5. Non-entrance UTMs and URL-shaped props are dropped; server-side checkout_started is server-only and probe-aware.
{
  const { env, DB } = makeEnv({ SHIPSITE_DEPLOY_COMMIT_SHA: COMMIT });
  const res = await post(env, {
    name: "page_view",
    path: "https://evil.example/path?x=1",
    props: { entrance: false, utm_source: "evil", referrer: "https://evil.example/full?url", reason: "ok", note: "https://leak.example/?q=1" },
  }, { headers: { "x-shipsite-qa-visit": "qa-run-1" } });
  assert.equal(res.status, 200);
  assert.equal(DB.events[0].props.utm_source, undefined);
  assert.equal(DB.events[0].props.referrer, undefined);
  assert.equal(DB.events[0].props.note, undefined);
  assert.equal(DB.events[0].props.reason, "ok");
  assert.equal(DB.events[0].props.probe, 1);

  const id = await recordServerSiteEvent(env, "checkout_started", {
    provider: "waffo", order_id: "abc123", tier: "pro", site_version_id: "ver_caller_spoof",
  }, { probe: true });
  assert.match(id, /^evs_[0-9a-f]{16}$/);
  const serverRow = DB.events.at(-1);
  assert.equal(serverRow.name, "checkout_started");
  assert.equal(serverRow.props.site_version_id, undefined);
  assert.equal(serverRow.props.site_commit_sha, COMMIT);
  assert.equal(serverRow.props.probe, 1);
}

console.log("site-events checks passed");
