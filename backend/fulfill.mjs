// Shared fulfillment for verified payment events (repair spec, item 3).
// Callers (the Stripe webhook below and handleShipsiteRelay in worker.mjs)
// verify authenticity BEFORE calling: no signature or relay-secret check
// happens here. Selling is paused for this site (site-config
// publicSalesAllowed = false), so no checkout session of this project exists
// yet: an event that carries this project's tag is acknowledged and recorded
// (dedupe by Stripe event id) without granting anything, and an event with no
// matching project tag is acknowledged with no side effects at all. The
// order/entitlement grant arrives with checkout go-live and will use the same
// idempotent path keyed by event id + order id.
import { PLAN_CATALOG } from "./api.mjs";

const FULFILL_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

export async function fulfillStripeEvent(event, env) {
  if (!event || typeof event !== "object" || !FULFILL_EVENTS.has(event.type)) {
    return true; // unrelated notification: acknowledge, no side effects
  }
  const session = event?.data?.object;
  if (!session || typeof session !== "object") return false;
  if (session.payment_status !== "paid") {
    return true; // unpaid session stays pending until a paid event arrives
  }

  const projectId = String(env.SHIPSITE_PROJECT_ID ?? "");
  const meta = session.metadata ?? {};
  if (projectId && String(meta.shipsite_project_id ?? "") !== projectId) {
    // Another project's (or an untagged) session: acknowledge only.
    return true;
  }

  // The tier the session bought must exist in this site's catalog.
  const tierId = String(meta.shipsite_tier_id ?? "");
  if (tierId && !PLAN_CATALOG[tierId]) {
    console.error("fulfill-unknown-tier:", tierId);
    return false; // unknown plan: never grant, let the provider retry/alert
  }

  if (!env.DB) {
    console.error("fulfill-missing-binding: no D1 database bound (env.DB)");
    return false;
  }

  const orderId = String(session.id ?? "");
  const eventId = String(event.id ?? "");
  try {
    // Dedupe by Stripe event id across webhook and relay: a replayed or
    // already-processed event is a no-op.
    const inserted = await env.DB.prepare(
      "INSERT OR IGNORE INTO shipsite_fulfillment_events (event_id, order_id, kind, created_at) VALUES (?, ?, ?, ?)"
    ).bind(eventId, orderId, event.type, Date.now()).run();
    if ((inserted?.meta?.changes ?? 0) === 0) {
      return true; // already processed
    }
    // No local checkout orders exist while selling is paused, so there is
    // nothing to grant here; the recorded row is the audit + dedupe marker.
    // Checkout go-live adds the grant (idempotent by store+mode+order) here.
    return true;
  } catch (error) {
    console.error("fulfill-write-failed:", error?.message ?? error);
    return false;
  }
}
