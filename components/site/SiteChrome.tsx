// The site's own chrome: header and footer, styled in the calm-roster
// system (app/globals.css). Reads the approved nav and footer groups from
// lib/site-config.json; every page renders <SiteHeader /> and <SiteFooter />.
"use client";
import { Fragment } from "react";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/site-config";
import { siteConfig } from "@/lib/site-config";
import { SiteEvents } from "@/components/SiteEvents";
import { AccountArea } from "@/components/AccountArea";
import MobileMenu from "./MobileMenu";

const brand = siteConfig.brandName ?? "Employee Schedule Maker";

/** The signature mark: a seven-bar week strip, two bars filled like shifts. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" role="img" aria-label={brand} focusable="false">
      <rect x="1" y="1" width="26" height="26" rx="6" fill="#1E3A8A" />
      {[4, 8, 12, 16, 20].map((x, i) => (
        <rect key={x} x={x} y={5} width={3} height={18} rx={1.5}
          fill={i === 1 || i === 3 ? "#FFFFFF" : "rgba(255,255,255,0.45)"} />
      ))}
    </svg>
  );
}

export function SiteHeader({ config = siteConfig, currentPath }: { config?: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const current = currentPath ?? pathname ?? "/";
  return (
    <header className="esm-header" style={{ position: "relative" }}>
      <SiteEvents />
      <a className="esm-skip-link" href="#main">Skip to main content</a>
      <div className="esm-header-inner">
        <a className="esm-brand" href="/" aria-label={`${brand} home`}>
          {config.brandLogo
            ? <img className="brand-logo" src={config.brandLogo} alt={`${brand} logo`} width={28} height={28} />
            : <BrandMark />}
          <span>{brand}</span>
        </a>
        <nav className="esm-nav" aria-label="Main">
          {(config.nav ?? []).map((item) => (
            <a key={item.href} href={item.href} aria-current={item.href === current ? "page" : undefined}>
              {item.label}
            </a>
          ))}
        </nav>
        <span className="esm-header-spacer" />
        <a className="esm-header-cta" href="/#tool">Make a schedule</a>
        <AccountArea />
        <MobileMenu items={config.nav ?? []} />
      </div>
    </header>
  );
}

function formatLastUpdated(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

export function SiteFooter({ config = siteConfig, lastUpdated }: { config?: SiteConfig; lastUpdated?: string }) {
  return (
    <footer className="esm-footer">
      <div className="esm-footer-inner">
        <div className="esm-footer-cols">
          <div>
            <a className="esm-brand" href="/" aria-label={`${brand} home`}>
              {config.brandLogo
                ? <img className="brand-logo" src={config.brandLogo} alt={`${brand} logo`} width={28} height={28} />
                : <BrandMark />}
              <span>{brand}</span>
            </a>
          </div>
          {(config.footerGroups ?? []).map((group) => (
            <Fragment key={group.title}>
              <div>
                <h3>{group.title}</h3>
                <ul>
                  {group.links.map((link) => (
                    <li key={link.href}>
                      <a href={link.href}>{link.label}</a>
                    </li>
                  ))}
                </ul>
              </div>
            </Fragment>
          ))}
        </div>
        {config.footerNote ? <p className="esm-footer-note">{config.footerNote}</p> : null}
        {lastUpdated ? (
          <p className="esm-footer-note">
            Last updated: <time dateTime={lastUpdated}>{formatLastUpdated(lastUpdated)}</time>
          </p>
        ) : null}
      </div>
    </footer>
  );
}
