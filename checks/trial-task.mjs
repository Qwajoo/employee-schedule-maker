import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import worker from "../worker.mjs";
import { recordServerSiteEvent } from "../backend/site-events.mjs";
import {
  TRIAL_TASK_PROJECT_ID,
  buildTrialTaskReceipt,
  recordTrialTaskSettlement,
  trialTaskEventId,
} from "../backend/trial-task.mjs";

const ORIGIN = "https://employeeschedulemaker.app";
const VERSION = "ver_trial_task_test";

class MockD1 {
  constructor() {
    this.rows = [];
    this.inserts = [];
  }
  prepare(sql) {
    const db = this;
    return {
      bind(...args) {
        return {
          async run() {
            if (/INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+shipsite_events/i.test(sql)) {
              const [id, name, path, props, occurred_at, sid, probe, created_at] = args;
              const orIgnore = /INSERT\s+OR\s+IGNORE/i.test(sql);
              db.inserts.push({ sql, orIgnore });
              if (db.rows.some((row) => row.id === id)) {
                if (orIgnore) return { meta: { changes: 0 } };
                throw new Error("unique constraint");
              }
              db.rows.push({ id, name, path, props, occurred_at, sid, probe, created_at });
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
  async batch(statements) {
    for (const statement of statements) await statement.run();
    return [];
  }
}

function makeEnv() {
  const DB = new MockD1();
  return {
    env: {
      DB,
      SHIPSITE_PROJECT_ID: TRIAL_TASK_PROJECT_ID,
      SHIPSITE_ENVIRONMENT: "production",
      NEXT_PUBLIC_SITE_URL: ORIGIN,
      SHIPSITE_EVENT_VERSION: VERSION,
      SHIPSITE_BUILD_VERSION: VERSION,
    },
    DB,
  };
}

function expectedId(stableJobId) {
  const hex = createHash("sha256")
    .update(JSON.stringify(["trial_task", TRIAL_TASK_PROJECT_ID, stableJobId]), "utf8")
    .digest("hex");
  return "evs_" + hex.slice(0, 16);
}

function baseSettlement(overrides = {}) {
  return {
    settled: true,
    stableJobId: "job_free_1",
    reservation: { reserved: true, access: "free", kind: "free_allowance" },
    delivery: { final: true, usable: true, serverVerified: true },
    cost_micros: 12000,
    allowance: 20,
    ...overrides,
  };
}

function parsedRows(DB) {
  return DB.rows.map((row) => ({ ...row, parsed: JSON.parse(row.props) }));
}

// No external calls of any kind may be made by receipt code.
let fetchCalls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  fetchCalls += 1;
  return originalFetch(...args);
};

try {
  // 1. Deterministic id, INSERT OR IGNORE, free access, build marker, no PII.
  {
    const { env, DB } = makeEnv();
    const settlement = baseSettlement({
      email: "worker@example.com",
      user_sub: "google-sub-123",
      site_version_id: "ver_forged",
    });
    const result = await recordTrialTaskSettlement(env, settlement);
    assert.equal(result.written, true);
    assert.equal(result.id, expectedId("job_free_1"));
    assert.equal(DB.inserts.length, 1);
    assert.equal(DB.inserts[0].orIgnore, true);
    assert.equal(DB.rows.length, 1);
    const row = parsedRows(DB)[0];
    assert.equal(row.name, "trial_task");
    assert.equal(row.sid, null);
    assert.equal(row.probe, 0);
    assert.equal(row.parsed.access, "free");
    assert.equal(row.parsed.outcome, "ok");
    assert.equal(row.parsed.cost_micros, 12000);
    assert.equal(row.parsed.allowance, 20);
    assert.equal(row.parsed.hit, null);
    assert.equal(row.parsed.covered_from, null);
    assert.equal(row.parsed.site_version_id, VERSION);
    const serialized = JSON.stringify(DB.rows);
    for (const secret of ["worker@example.com", "google-sub-123", "account", "email", "job_free_1"]) {
      assert.equal(serialized.includes(secret), false, secret);
    }
  }

  // 2. Paid subscription and paid pack reservations: never inferred from lane/plan/price.
  {
    const { env, DB } = makeEnv();
    await recordTrialTaskSettlement(env, baseSettlement({
      stableJobId: "job_paid_sub",
      reservation: { reserved: true, access: "paid", kind: "subscription" },
      cost_micros: 450000,
    }));
    await recordTrialTaskSettlement(env, baseSettlement({
      stableJobId: "job_paid_pack",
      reservation: { reserved: true, access: "paid", kind: "pack", packId: "credits_50" },
      lane: "device",
      currentPlan: "free",
      plan: "free",
      price: 0,
      costMicros: 800000,
      delivery: { final: true, usable: true, serverVerified: true, lane: "cloud" },
    }));
    // Page claims / lane / current plan without reservation evidence write nothing.
    for (const [i, fake] of [
      { access: "paid", lane: "cloud" },
      { currentPlan: "pro", price: 9, tier: "pro" },
      { reservation: { access: "paid", reserved: false } },
    ].entries()) {
      const out = await recordTrialTaskSettlement(env, baseSettlement({
        stableJobId: "fake_access_" + i,
        reservation: undefined,
        ...fake,
      }));
      assert.equal(out.written, false);
    }
    const rows = parsedRows(DB);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].parsed.access, "paid");
    assert.equal(rows[0].parsed.cost_micros, 450000);
    assert.equal(rows[0].parsed.hit, 0);
    assert.equal(rows[1].parsed.access, "paid");
    assert.equal(rows[1].parsed.cost_micros, 800000);
  }

  // 3. Failure, non-final outcome and retries (cumulative cost incl. retries).
  {
    const { env, DB } = makeEnv();
    const failed = await recordTrialTaskSettlement(env, baseSettlement({
      stableJobId: "job_failed",
      delivery: { final: true, usable: false, status: "failed", serverVerified: true },
      attemptCostsMicros: [100000, 150000, 170000],
    }));
    assert.equal(failed.written, true);
    const row = parsedRows(DB)[0];
    assert.equal(row.parsed.outcome, "error");
    assert.equal(row.parsed.cost_micros, 420000);

    for (const [i, delivery] of [
      { final: false, usable: true },
      { final: true, usable: null },
      undefined,
    ].entries()) {
      const out = await recordTrialTaskSettlement(env, baseSettlement({
        stableJobId: "job_pending_" + i,
        delivery,
      }));
      assert.equal(out.written, false);
    }
    assert.equal(DB.rows.length, 1);
  }

  // 4. Replay and concurrent replay: at most one row per logical job, identical id.
  {
    const { env, DB } = makeEnv();
    const settlement = baseSettlement({ stableJobId: "job_replay" });
    const results = await Promise.all(Array.from({ length: 8 }, () => recordTrialTaskSettlement(env, settlement)));
    assert.ok(results.every((r) => r.id === expectedId("job_replay")));
    assert.equal(results.filter((r) => r.written).length, 1);
    assert.equal(results.filter((r) => r.duplicate).length, 7);
    const again = await recordTrialTaskSettlement(env, settlement);
    assert.equal(again.written, false);
    assert.equal(again.id, expectedId("job_replay"));
    assert.equal(DB.rows.length, 1);
    assert.equal(await trialTaskEventId("job_replay"), expectedId("job_replay"));
  }

  // 5. 30-day allowance and first-hit concurrency dedupe, null unknowns, coverage proof.
  {
    const { env, DB } = makeEnv();
    const allowance = 3;
    const used = new Map();
    const hitClaimed = new Set();
    const atomicSettle = (accountKey) => {
      const next = (used.get(accountKey) || 0) + 1;
      used.set(accountKey, next);
      const firstReached = next >= allowance && !hitClaimed.has(accountKey);
      if (firstReached) hitClaimed.add(accountKey);
      return { allowance, usedAfter: next, firstReached, atomic: true, deduped: true };
    };
    await Promise.all(["job_l1", "job_l2", "job_l3"].map((stableJobId) => recordTrialTaskSettlement(env, baseSettlement({
      stableJobId,
      allowance: undefined,
      freeLimit: atomicSettle("account-A"),
    }))));
    await recordTrialTaskSettlement(env, baseSettlement({
      stableJobId: "job_l4",
      freeLimit: atomicSettle("account-A"),
    }));
    const limitRows = parsedRows(DB).map((r) => r.parsed);
    assert.equal(limitRows.reduce((sum, p) => sum + p.hit, 0), 1);
    assert.ok(limitRows.every((p) => p.allowance === allowance));

    // Coverage timestamp is only kept with continuous + complete evidence.
    await recordTrialTaskSettlement(env, baseSettlement({
      stableJobId: "job_coverage",
      covered_from: "2024-01-01T00:00:00.000Z",
    }));
    await recordTrialTaskSettlement(env, baseSettlement({
      stableJobId: "job_coverage_ok",
      cost_micros: -5,
      coverage: { complete: true, continuous: true, since: "2026-12-01T00:00:00.000Z" },
    }));
    const coverageRows = parsedRows(DB).slice(-2).map((r) => r.parsed);
    assert.equal(coverageRows[0].covered_from, null);
    assert.equal(coverageRows[1].covered_from, "2026-12-01T00:00:00.000Z");
    assert.equal(coverageRows[1].cost_micros, null);
  }

  // 6. Exclusions: owner, sample, probe, test, consent refusal/withdrawal, opt-out.
  {
    const { env, DB } = makeEnv();
    const excluded = [
      { owner: true },
      { sample: true },
      { traffic: { isSample: true } },
      { probe: 1 },
      { traffic: { probe: true } },
      { test: true },
      { testMode: true },
      { livemode: false },
      { mode: "test" },
      { consent: false },
      { consent: "denied" },
      { traffic: { consent: "withdrawn" } },
      { optOut: true },
      { traffic: { optedOut: true } },
      { dnt: true },
      { gpc: true },
    ];
    for (const [i, flags] of excluded.entries()) {
      const out = await recordTrialTaskSettlement(env, baseSettlement({ stableJobId: "excluded_" + i, ...flags }));
      assert.equal(out.written, false, JSON.stringify(flags));
      assert.equal(out.reason, "excluded_traffic");
    }
    assert.equal(DB.rows.length, 0);
  }

  // 7. Device work without reliable server completion evidence is never written.
  {
    const { env, DB } = makeEnv();
    const noProof = await recordTrialTaskSettlement(env, baseSettlement({
      stableJobId: "device_unverified",
      lane: "device",
      delivery: { final: true, usable: true },
    }));
    assert.equal(noProof.written, false);
    assert.equal(noProof.reason, "unproven_final_outcome");
    assert.equal(DB.rows.length, 0);

    const missingJobId = await recordTrialTaskSettlement(env, baseSettlement({ stableJobId: undefined }));
    assert.equal(missingJobId.written, false);
    assert.equal(missingJobId.reason, "missing_stable_job_id");

    const pureOnly = await buildTrialTaskReceipt(env, baseSettlement({ projectId: "prj_other" }));
    assert.equal(pureOnly.ok, false);
    assert.equal(pureOnly.reason, "project_mismatch");
  }

  // 8. Browser submissions of trial_task always get HTTP 400 and store nothing;
  //    the generic server-event helper also refuses trial_task.
  {
    const { env, DB } = makeEnv();
    await assert.rejects(() => recordServerSiteEvent(env, "trial_task", {}), /not_a_server_event/);
    for (const body of [
      { name: "trial_task", path: "/", props: { access: "paid", outcome: "ok" } },
      { events: [{ name: "page_view", path: "/", props: {} }, { name: "trial_task", path: "/", props: {} }] },
    ]) {
      const response = await worker.fetch(new Request(`${ORIGIN}/api/_site/events`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify(body),
      }), env, {});
      assert.equal(response.status, 400);
    }
    assert.equal(DB.rows.length, 0);

    // DNT / GPC / opt-out requests on the browser route store nothing either.
    for (const headers of [{ dnt: "1" }, { "sec-gpc": "1" }, { "x-shipsite-opt-out": "1" }]) {
      const response = await worker.fetch(new Request(`${ORIGIN}/api/_site/events`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
        body: JSON.stringify({ name: "page_view", path: "/", props: {} }),
      }), env, {});
      assert.equal(response.status, 200);
    }
    assert.equal(DB.rows.length, 0);
  }

  assert.equal(fetchCalls, 0, "receipt code and isolated checks must make zero network calls");
} finally {
  globalThis.fetch = originalFetch;
}

console.log("trial-task checks passed");
