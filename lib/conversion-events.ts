import { track } from "@/lib/shipsite-events";

/** Report a checkout session that the server actually created (Waffo). Checkout is currently paused. */
export function reportCheckoutAttempt(planId: string, orderId?: string): void {
  if (!planId) return;
  track("checkout_start", {
    plan_id: planId,
    provider: "waffo",
    ...(orderId ? { order_id: orderId } : {}),
  });
}

/** Report a purchase only after server-side verification of the original paid order. */
export function reportVerifiedPurchase(input: {
  planId: string;
  orderId: string;
  amountUsd?: number;
}): void {
  if (!input.orderId || !input.planId) return;
  const key = `esm:purchase-reported:${input.orderId}`;
  try {
    if (window.sessionStorage.getItem(key)) return;
    window.sessionStorage.setItem(key, "1");
  } catch {
    // Storage unavailable: still report once for this confirmation.
  }
  track("purchase", {
    plan_id: input.planId,
    provider: "waffo",
    order_id: input.orderId,
    ...(typeof input.amountUsd === "number" && Number.isFinite(input.amountUsd)
      ? { amount_usd: input.amountUsd }
      : {}),
  });
}

/** Report first Pro-gated use once per account on this device. */
export function reportFirstPaidUse(accountKey: string, planId = "pro"): void {
  const key = `esm:first-paid-use:${accountKey || "pro"}`;
  try {
    if (window.localStorage.getItem(key)) return;
    window.localStorage.setItem(key, "1");
  } catch {
    // Fall through and report when storage is unavailable.
  }
  track("first_paid_use", { plan_id: planId });
}
