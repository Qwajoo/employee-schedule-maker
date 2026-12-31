// The pricing page's real checkout and billing-portal links. These are plain
// anchors, not fetch-buttons: the Shipsite funnel reports a click on
// a[data-shipsite-checkout][data-shipsite-cta] and the Worker answers
// GET /api/pay/checkout?plan=<tier id> for the browser itself — a redirect to
// sign-in when signed out, a redirect to Waffo's hosted checkout when not —
// so navigation works without JavaScript.
export function CheckoutButton({
  tier,
  className,
  label,
}: {
  tier: "pro" | "pro-annual";
  className: string;
  label: string;
}) {
  return (
    <a
      className={className}
      href={`/api/pay/checkout?plan=${tier}`}
      data-shipsite-checkout
      data-product={tier}
      data-shipsite-cta
    >
      {label}
    </a>
  );
}

export function BillingPortal({ className }: { className: string }) {
  return (
    <a className={className} href="/api/pay/portal" data-shipsite-billing-portal>
      Manage or cancel subscription
    </a>
  );
}
