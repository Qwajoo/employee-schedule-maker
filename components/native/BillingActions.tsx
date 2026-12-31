"use client";

import { useState } from "react";

type PayResponse = { url?: string; error?: string; detail?: string };

async function startPay(endpoint: string, body?: unknown): Promise<PayResponse> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await res.json().catch(() => ({}))) as PayResponse;
}

function isRedirectUrl(url: string) {
  return url.startsWith("https://");
}

export function CheckoutButton({
  tier,
  className,
  label,
}: {
  tier: "pro" | "pro_annual";
  className: string;
  label: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function start() {
    setBusy(true);
    setMessage("");
    try {
      const data = await startPay("/api/pay/checkout", { tier });
      if (typeof data.url === "string" && isRedirectUrl(data.url)) {
        window.location.assign(data.url);
        return;
      }
      setMessage(data.detail || data.error || "Checkout is not available right now. Please try again later.");
    } catch {
      setMessage("Checkout is not available right now. Please try again later.");
    }
    setBusy(false);
  }

  return (
    <span className="esm-buy">
      <button
        type="button"
        className={className}
        data-shipsite-checkout
        data-shipsite-tier={tier}
        onClick={start}
        disabled={busy}
      >
        {busy ? "Starting checkout…" : label}
      </button>
      {message ? (
        <span className="esm-plan-soon" role="status">
          {message}
        </span>
      ) : null}
    </span>
  );
}

export function BillingPortal({ className }: { className: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function open() {
    setBusy(true);
    setMessage("");
    try {
      const data = await startPay("/api/pay/portal");
      if (typeof data.url === "string" && isRedirectUrl(data.url)) {
        window.location.assign(data.url);
        return;
      }
      setMessage(data.detail || "No active subscription was found for this browser.");
    } catch {
      setMessage("The billing portal could not be opened. Please try again.");
    }
    setBusy(false);
  }

  return (
    <span className="esm-buy">
      <button type="button" className={className} data-shipsite-billing-portal onClick={open} disabled={busy}>
        {busy ? "Opening billing portal…" : "Manage or cancel subscription"}
      </button>
      {message ? (
        <span className="esm-plan-soon" role="status">
          {message}
        </span>
      ) : null}
    </span>
  );
}
