"use client";

import { useSearchParams } from "next/navigation";

export default function PricingCheckoutNotice() {
  const params = useSearchParams();
  if (params.get("checkout") !== "coming-soon") return null;
  return (
    <div className="esm-checkout-status-notice" role="status" aria-live="polite">
      <strong>Checkout opening soon — no charge today.</strong>{" "}
      Paid checkout is currently paused, so no payment session was started and nothing was charged. Free scheduling for up to 5 staff in one week remains available.
    </div>
  );
}
