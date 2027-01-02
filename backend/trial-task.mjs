// Server-only trial_task receipt contract for fixed project prj_c2287521-ca4.
//
// This module is deliberately NOT mounted on any HTTP route and is NOT called
// from checkout, payment webhooks or browser task state. A row may only be
// written by server code at a proven final settlement of one logical job that
// holds a stable server job id and the actual reserved entitlement evidence.
// Browsers remain rejected with 400 by backend/site-events.mjs.

import { serverEventVersion } from "./site-events.mjs";

export const TRIAL_TASK_PROJECT_ID = "prj_c2287521-ca4";
const COMMIT_RE = /^[0-9a-f]{40}$/;
const EVENT_NAME = "trial_task";
const encoder = new TextEncoder();

function isNonEmptyId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}

function positiveInt(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function nonNegativeInt(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function isoTime(value) {
  if (typeof value !== "string" || !value.includes("T")) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function truthyFlag(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

// Owner, sample, probe, test and consent/opt-out exclusions. Never trust a
// caller to put these into props; excluded traffic produces no row at all.
export function isTrialTaskExcluded(env, settlement = {}) {
  const traffic = { ...(settlement.traffic || {}), ...(settlement.privacy || {}) };
  for (const source of [settlement, traffic]) {
    for (const key of [
      "owner", "isOwner", "sample", "isSample", "demo", "probe", "isProbe",
      "test", "isTest", "testMode", "synthetic", "optOut", "optedOut", "dnt", "gpc",
    ]) {
      if (truthyFlag(source[key])) return true;
    }
    if (source.livemode === false || source.livemode === 0 || source.mode === "test") return true;
    const consent = source.consent ?? source.consentState;
    if (consent === false || (typeof consent === "string" &&
        /^(?:false|denied|declined|withdrawn|revoked|opt_?out)$/i.test(consent))) return true;
  }
  return false;
}

function trustedBuildMarker(env, props) {
  const version = serverEventVersion(env);
  if (version) {
    props.site_version_id = version;
    return props;
  }
  for (const key of ["SHIPSITE_DEPLOY_COMMIT_SHA", "SHIPSITE_DEPLOY_COMMIT", "SHIPSITE_BUILD_COMMIT_SHA"]) {
    const value = env?.[key];
    if (typeof value === "string" && COMMIT_RE.test(value.trim())) {
      props.site_commit_sha = value.trim();
      return props;
    }
  }
  return props;
}

export async function trialTaskEventId(stableJobId) {
  if (!isNonEmptyId(stableJobId)) throw new Error("invalid_stable_job_id");
  const input = JSON.stringify([EVENT_NAME, TRIAL_TASK_PROJECT_ID, stableJobId]);
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return "evs_" + hex.slice(0, 16);
}

function readCostMicros(settlement) {
  const direct = settlement.cost_micros ?? settlement.costMicros;
  if (direct !== undefined && direct !== null) return nonNegativeInt(direct);
  if (Array.isArray(settlement.attemptCostsMicros) && settlement.attemptCostsMicros.length > 0 &&
      settlement.attemptCostsMicros.length <= 100) {
    let total = 0;
    for (const item of settlement.attemptCostsMicros) {
      const value = nonNegativeInt(item);
      if (value === null || total > Number.MAX_SAFE_INTEGER - value) return null;
      total += value;
    }
    return total;
  }
  return null;
}

function readOutcome(settlement) {
  const delivery = settlement.delivery;
  if (!delivery || typeof delivery !== "object" || delivery.final !== true) return null;
  const deviceWork = settlement.lane === "device" || settlement.execution === "device" || delivery.lane === "device";
  // Device-local work is never accepted from a page claim alone.
  if (deviceWork && delivery.serverVerified !== true && delivery.serverEvidence !== true) return null;
  const failed = delivery.usable === false || delivery.status === "failed" ||
    delivery.outcome === "error" || delivery.error === true;
  if (delivery.usable === true && !failed) return "ok";
  if (failed) return "error";
  return null;
}

function readAllowance(settlement, freeLimit) {
  return positiveInt(settlement.allowance ?? settlement.allowance30d ?? freeLimit?.allowance);
}

function readHit(access, allowance, freeLimit) {
  if (access === "paid") return 0;
  if (!freeLimit || typeof freeLimit !== "object") return null;
  // hit=1 requires an atomic, concurrency-deduped server allowance transition.
  if (freeLimit.atomic !== true || freeLimit.deduped !== true) return null;
  const usedAfter = nonNegativeInt(freeLimit.usedAfter ?? freeLimit.used);
  if (usedAfter === null || allowance === null || typeof freeLimit.firstReached !== "boolean") return null;
  return freeLimit.firstReached && usedAfter >= allowance ? 1 : 0;
}

function readCoveredFrom(settlement) {
  const coverage = settlement.coverage && typeof settlement.coverage === "object" ? settlement.coverage : null;
  const proven = coverage
    ? coverage.complete === true && coverage.continuous === true
    : settlement.coverageComplete === true && settlement.coverageContinuous === true;
  if (!proven) return null;
  return isoTime(coverage?.since ?? settlement.covered_from ?? settlement.coveredFrom);
}

// Pure receipt builder. Returns { ok: true, id, props } or { ok: false, reason }.
// Access is read ONLY from the actual server reservation (free/paid incl. packs),
// never from lane, plan, tier, price or page claims.
export async function buildTrialTaskReceipt(env, settlement = {}) {
  if (!settlement || typeof settlement !== "object" || Array.isArray(settlement)) {
    return { ok: false, reason: "invalid_settlement" };
  }
  if (settlement.projectId !== undefined && settlement.projectId !== TRIAL_TASK_PROJECT_ID) {
    return { ok: false, reason: "project_mismatch" };
  }
  const envProject = env?.SHIPSITE_PROJECT_ID;
  if (envProject !== undefined && envProject !== "" && envProject !== TRIAL_TASK_PROJECT_ID) {
    return { ok: false, reason: "project_mismatch" };
  }
  if (settlement.settled !== true || settlement.source === "browser" || settlement.browserClaim === true) {
    return { ok: false, reason: "not_server_settled" };
  }
  if (!isNonEmptyId(settlement.stableJobId)) return { ok: false, reason: "missing_stable_job_id" };
  const reservation = settlement.reservation;
  if (!reservation || typeof reservation !== "object" || reservation.reserved !== true ||
      (reservation.access !== "free" && reservation.access !== "paid")) {
    return { ok: false, reason: "no_reserved_entitlement_evidence" };
  }
  if (isTrialTaskExcluded(env, settlement)) return { ok: false, reason: "excluded_traffic" };
  const outcome = readOutcome(settlement);
  if (!outcome) return { ok: false, reason: "unproven_final_outcome" };

  const freeLimit = settlement.freeLimit;
  const allowance = readAllowance(settlement, freeLimit);
  const props = {
    access: reservation.access,
    outcome,
    cost_micros: readCostMicros(settlement),
    allowance,
    hit: readHit(reservation.access, allowance, freeLimit),
    covered_from: readCoveredFrom(settlement),
  };
  trustedBuildMarker(env, props);
  const id = await trialTaskEventId(settlement.stableJobId);
  return { ok: true, id, props };
}

// Writes at most one row per logical job. Best-effort: measurement failures never
// block, delay or alter delivery, billing, credits or entitlements.
export async function recordTrialTaskSettlement(env, settlement = {}) {
  if (!env?.DB) return { written: false, id: null, reason: "storage_unavailable" };
  let receipt;
  try {
    receipt = await buildTrialTaskReceipt(env, settlement);
  } catch {
    return { written: false, id: null, reason: "receipt_build_failed" };
  }
  if (!receipt.ok) return { written: false, id: null, reason: receipt.reason };

  const nowMs = Date.now();
  const occurredAt = new Date(nowMs).toISOString();
  try {
    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid, probe, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      receipt.id,
      EVENT_NAME,
      "",
      JSON.stringify(receipt.props),
      occurredAt,
      null,
      0,
      nowMs,
    ).run();
    const changes = result?.meta?.changes;
    const inserted = changes === undefined ? true : Number(changes) === 1;
    return {
      written: inserted,
      duplicate: !inserted,
      id: receipt.id,
      ...(inserted ? {} : { reason: "duplicate" }),
    };
  } catch {
    return { written: false, id: receipt.id, reason: "storage_failed" };
  }
}

export const writeTrialTaskReceipt = recordTrialTaskSettlement;
