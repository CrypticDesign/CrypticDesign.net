"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import PortalIcon from "@/components/EcosystemPortalIcon";
import ResponsiveSectionNavigation from "@/components/ResponsiveSectionNavigation";
import { CREATOR_STUDIO_PATH, MASTER_CONTROL_PATH } from "@/lib/site-navigation";

/** Pages inside the current tile. They use the same third row as Arcade, Music and Video. */
export type SectionPage = { label: string; href: string; current: boolean; onSelect: () => void };

/**
 * Section navigation for My Home. Render it only where the page itself is available, and pass
 * masterControl only for a verified operator. siteOrigin is set on the separate operator address.
 */
export default function MyHomeNavigation({ creatorStudio = true, masterControl = null, siteOrigin = "", pages }: {
  creatorStudio?: boolean;
  masterControl?: string | null;
  siteOrigin?: string;
  pages?: SectionPage[];
}) {
  const pathname = usePathname();
  const items = [
    { path: "/", href: siteOrigin + "/", label: "Overview", description: "My Home", icon: "home" as const },
    ...(creatorStudio ? [{ path: CREATOR_STUDIO_PATH, href: siteOrigin + CREATOR_STUDIO_PATH, label: "Creator Studio", description: "Write & submit stories", icon: "studio" as const }] : []),
    ...(masterControl ? [{ path: MASTER_CONTROL_PATH, href: masterControl, label: "Master Control", description: "Review & publish", icon: "worlds" as const }] : []),
  ];
  const current = items.find((item) => item.path === pathname);
  const links = pages?.map((page) => (
    <a
      href={page.href}
      key={page.href}
      aria-current={page.current ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        page.onSelect();
      }}
    >
      {page.label}
    </a>
  ));
  const tile = (item: (typeof items)[number]) => (
    <>
      <span className="entertainment-navigation__icon"><PortalIcon name={item.icon} /></span>
      <span className="entertainment-navigation__copy"><strong>{item.label}</strong><small>{item.description}</small></span>
    </>
  );
  const link = (item: (typeof items)[number]) => (
    <Link href={item.href} key={item.path} prefetch={false} className="entertainment-navigation__item" data-theme="blue" aria-current={item === current ? "page" : undefined}>{tile(item)}</Link>
  );
  return (
    <section className="entertainment-navigation my-home-navigation" data-section-theme="blue" aria-label="Explore My Home">
      <div className="shell entertainment-navigation__viewport">
        <ResponsiveSectionNavigation
          label="My Home"
          current={current?.label ?? "Overview"}
          className="my-home-navigation__bar"
          ariaLabel="My Home sections"
          desktopChildren={items.map((item) => item === current && links ? (
            <details key={item.path} className="entertainment-navigation__item-drawer" data-theme="blue" data-open open>
              <summary className="entertainment-navigation__item" data-theme="blue" aria-current="page" onClick={(event) => { event.preventDefault(); pages?.[0].onSelect(); }}>{tile(item)}</summary>
              <nav className="entertainment-navigation__item-options" data-open aria-label={`${item.label} drawer`}>{links}</nav>
            </details>
          ) : link(item))}
        >
          {items.map(link)}
        </ResponsiveSectionNavigation>
        {current && links && (
          <details key={pages?.find((page) => page.current)?.href} className="arcade-filter-menu" data-theme="blue">
            <summary><span>{current.label} navigation</span><strong>{pages?.find((page) => page.current)?.label}</strong></summary>
            <nav aria-label={`Compact ${current.label} navigation`}>{links}</nav>
          </details>
        )}
      </div>
    </section>
  );
}
