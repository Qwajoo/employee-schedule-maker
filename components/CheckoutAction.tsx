"use client";

import { useEffect, useState } from "react";

type CheckoutActionProps = {
  planId: string;
  label: string;
  comingSoonLabel?: string;
  className?: string;
  showFreeLink?: boolean;
};

/**
 * A paid-plan checkout link to /api/pay/checkout. It always renders the
 * checkout anchor (with its data-shipsite-checkout and data-product hooks).
 * While Pro sales are paused (selling !== true on /api/pay/plan), the link
 * lands on /pricing/?checkout=coming-soon via the backend's 303 redirect,
 * and shows a coming-soon label, a no-charge note and a continue-free link.
 */
export default function CheckoutAction({
  planId,
  label,
  comingSoonLabel,
  className = "esm-button-primary",
  showFreeLink = true,
}: CheckoutActionProps) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/pay/plan", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const proAvailable = data.tiers?.pro?.available === true;
        const tierAvailable = data.tiers?.[planId]?.available !== false;
        setReady(data.selling === true && proAvailable && tierAvailable);
      })
      .catch(() => {
        if (!cancelled) setReady(false);
      });
    return () => {
      cancelled = true;
    };
  }, [planId]);

  if (ready) {
    return (
      <a
        className={className}
        href={`/api/pay/checkout?plan=${encodeURIComponent(planId)}`}
        data-shipsite-checkout="true"
        data-product={planId}
        data-shipsite-cta=""
      >
        {label}
      </a>
    );
  }

  return (
    <span className="esm-checkout-action">
      <a
        className={className}
        href={`/api/pay/checkout?plan=${encodeURIComponent(planId)}`}
        data-shipsite-checkout="true"
        data-product={planId}
        data-shipsite-cta=""
      >
        {comingSoonLabel ?? `${label} (coming soon)`}
      </a>
      <span className="esm-checkout-note">Checkout opening soon — no charge today</span>
      {showFreeLink ? (
        <a className="esm-checkout-free-link" href="/#tool">
          Continue with the free tool
        </a>
      ) : null}
    </span>
  );
}
