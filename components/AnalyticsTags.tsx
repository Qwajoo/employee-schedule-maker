"use client";

// The owner's analytics tags (lib/site-config.json, analyticsTags), loaded on
// the production build only. Shipsite keeps analyticsTags current; this loader
// reads it and appends each vendor's tag once, per the owner-accounts
// bootstrap contract (GA4 gtag, Clarity, GTM, Cloudflare beacon, Plausible
// with its configured src and data-domain). Renders nothing; the tags live in
// document.head, appended by the effect below.
import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

type Tags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

function addScript(src: string, attrs: Record<string, string> = {}) {
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
  document.head.appendChild(script);
}

export function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = siteConfig.analyticsTags as Tags | undefined;
    if (!tags || typeof tags !== "object") return;
    const w = window as any;

    if (tags.ga4 && !w.__shipsiteGa4) {
      w.__shipsiteGa4 = tags.ga4;
      w.dataLayer = w.dataLayer || [];
      w.gtag = function () {
        w.dataLayer.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }

    if (tags.clarity && !w.__shipsiteClarity) {
      w.__shipsiteClarity = tags.clarity;
      w.clarity =
        w.clarity ||
        function (...args: unknown[]) {
          (w.clarity.q = w.clarity.q || []).push(args);
        };
      addScript(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }

    if (tags.gtm && !w.__shipsiteGtm) {
      w.__shipsiteGtm = tags.gtm;
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      addScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }

    if (tags.cloudflare && !w.__shipsiteCfBeacon) {
      w.__shipsiteCfBeacon = tags.cloudflare;
      addScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    if (tags.plausible?.src && !w.__shipsitePlausible) {
      try {
        const src = new URL(tags.plausible.src);
        if (src.protocol === "https:") {
          w.__shipsitePlausible = src.toString();
          addScript(src.toString(), {
            ...(tags.plausible.domain ? { "data-domain": tags.plausible.domain } : {}),
          });
        }
      } catch {
        // An invalid configured URL is skipped, never guessed.
      }
    }
  }, []);

  return null;
}
