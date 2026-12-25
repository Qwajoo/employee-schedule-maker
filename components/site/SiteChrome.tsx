// The site's own chrome: header and footer, styled in the highlighter-roster
// system (app/globals.css). Reads the approved nav and footer groups from
// lib/site-config.json; every page renders <SiteHeader /> and <SiteFooter />.
import { Fragment } from "react";
import siteConfig from "@/lib/site-config.json";
import { SiteEvents } from "@/components/SiteEvents";
import MobileMenu from "./MobileMenu";

const brand = siteConfig.brandName ?? "Employee Schedule Maker";

/** The signature mark: a seven-bar week strip, two bars filled like shifts. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" role="img" aria-label={brand} focusable="false">
      <rect x="1" y="1" width="26" height="26" rx="6" fill="#FFD95A" />
      {[4, 8, 12, 16, 20].map((x, i) => (
        <rect key={x} x={x} y={5} width={3} height={18} rx={1.5}
          fill={i === 1 || i === 3 ? "#2B4C7E" : "rgba(31,43,59,0.35)"} />
      ))}
    </svg>
  );
}

export function SiteHeader({ path }: { path?: string }) {
  const current = path ?? (typeof window === "undefined" ? "/" : window.location.pathname);
  return (
    <header className="esm-header" style={{ position: "relative" }}>
      <SiteEvents />
      <div className="esm-header-inner">
        <a className="esm-brand" href="/" aria-label={`${brand} home`}>
          <BrandMark />
          <span>{brand}</span>
        </a>
        <nav className="esm-nav" aria-label="Main">
          {siteConfig.nav.map((item) => (
            <a key={item.href} href={item.href} aria-current={item.href === current ? "page" : undefined}>
              {item.label}
            </a>
          ))}
        </nav>
        <span className="esm-header-spacer" />
        <a className="esm-header-cta" href="/#tool">Make a schedule</a>
        <MobileMenu items={siteConfig.nav} />
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="esm-footer">
      <div className="esm-footer-inner">
        <div className="esm-footer-cols">
          <div>
            <a className="esm-brand" href="/" aria-label={`${brand} home`}>
              <BrandMark />
              <span>{brand}</span>
            </a>
          </div>
          {siteConfig.footerGroups.map((group) => (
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
        {siteConfig.footerNote ? <p className="esm-footer-note">{siteConfig.footerNote}</p> : null}
      </div>
    </footer>
  );
}
