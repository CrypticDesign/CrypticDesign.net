"use client";

import Image from "next/image";
import { useState } from "react";
import EcosystemPortalIcon from "@/components/EcosystemPortalIcon";

const LINKS = [
  { href: "/", label: "Home", tone: "blue" },
  { href: "/entertainment", label: "Play", tone: "cyan" },
  { href: "/community", label: "Community", tone: "indigo" },
  { href: "/professional", label: "Professional", tone: "violet" },
] as const;

/**
 * The site header for the operator address. Plain links return to the reader site. It loads no
 * analytics, player or member session, so the operator address stays isolated.
 */
export default function OperatorSiteHeader({ siteOrigin }: { siteOrigin: string }) {
  const [open, setOpen] = useState(false);
  return (
    <header
      className="site-header sticky top-0 z-50 border-b border-[#173049]/70 bg-[#05070df5] backdrop-blur-xl"
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <div className="shell site-header__inner flex items-center justify-between">
        <a href={siteOrigin + "/"} className="site-brand flex items-center gap-3 text-[12px] font-bold uppercase tracking-[.18em]">
          <Image src="/brand/cryptic-design-logo.svg" alt="" width={44} height={44} className="size-8 shrink-0 object-contain sm:size-11" priority />
          <span className="site-brand__copy"><strong>Cryptic Design</strong><small>Worlds to explore. Stories to live.</small></span>
        </a>
        <button type="button" className="site-primary-link site-menu-toggle" data-tone="blue" aria-label={`${open ? "Close" : "Open"} main menu — My Home`} aria-expanded={open} aria-controls="primary-navigation" onClick={() => setOpen(!open)}>
          <span>My Home</span>
          <EcosystemPortalIcon name={open ? "close" : "menu"} />
        </button>
        <nav id="primary-navigation" aria-label="Primary" className="primary-nav" data-mobile-open={open}>
          {LINKS.map((item) => (
            <a key={item.href} href={siteOrigin + item.href} data-tone={item.tone} aria-current={item.href === "/" ? "page" : undefined} className="site-primary-link"><span>{item.label}</span></a>
          ))}
          <a href={siteOrigin + "/search"} aria-label="Search" className="site-header__search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg><span className="site-header__search-label">Search</span></a>
          <div className="account-menu"><a href={siteOrigin + "/account"} data-tone="blue" className="utility-nav site-utility-link account-menu__trigger">Account</a></div>
        </nav>
      </div>
    </header>
  );
}
