import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import AccountNavigation from "@/components/AccountNavigation";
import SubNavBreadcrumbs from "@/components/SubNavBreadcrumbs";
import EntertainmentNavigation from "@/components/EntertainmentNavigation";
import CommunityNavigation from "@/components/CommunityNavigation";
import FabMediaPlayer from "@/components/player/FabMediaPlayer";
import { PlayerProvider } from "@/components/player/PlayerProvider";
import AnalyticsProvider, { AnalyticsPreferencesButton } from "@/components/AnalyticsProvider";
import { getInitialAccountAuthenticated } from "@/lib/server-account-state";
import { memberAuthAvailableForHeaders } from "@/lib/member-auth-environment";
import "./globals.css";
import "./singularis.css";
import "./responsive.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://crypticdesign.net"),
  title: { default: "Cryptic Design", template: "%s | Cryptic Design" },
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  description: "CrypticDesign.net — entertainment, professional services, and original releases.",
  twitter: { card: "summary_large_image", images: ["/share.png"] },
  openGraph: {
    url: "https://crypticdesign.net",
    siteName: "Cryptic Design",
    type: "website",
    images: [
      {
        url: "/share.png",
        width: 1200,
        height: 630,
        type: "image/png",
        alt: "Cryptic Design — entertainment, professional services, and original releases.",
      },
    ],
  },
};

function OperatorRoot({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <a className="skip-link" href="#main-content">Skip to operator console</a>
        <div id="main-content" tabIndex={-1}>{children}</div>
      </body>
    </html>
  );
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  if (requestHeaders.get("x-cry-operator-surface") === "1") {
    return <OperatorRoot>{children}</OperatorRoot>;
  }

  const memberAuthAvailable = memberAuthAvailableForHeaders(requestHeaders);
  const initialAuthenticated = memberAuthAvailable ? await getInitialAccountAuthenticated() : false;
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col antialiased">
        <a className="skip-link" href="#main-content">Skip to main content</a>
        <AnalyticsProvider>
        <PlayerProvider>
        <SiteHeader initialAuthenticated={initialAuthenticated} memberAuthAvailable={memberAuthAvailable} />
        <EntertainmentNavigation />
        <CommunityNavigation />
        <AccountNavigation initialAuthenticated={initialAuthenticated} />
        <SubNavBreadcrumbs position="top" />
        <div id="main-content" className="flex-1" tabIndex={-1}>{children}</div>
        <SubNavBreadcrumbs position="bottom" />
        <footer className="site-footer">
          <div className="site-footer__inner">
            <div className="site-footer__top">
              <div><h2>CRYPTIC DESIGN</h2><p>Independent research, design, development, and media production.</p></div>
              <div className="footer-columns">
                <div className="footer-column"><strong>PLATFORM</strong><Link href="/">My Home</Link><Link href="/entertainment">Entertainment</Link><Link href="/community">Community</Link><Link href="/professional">Professional</Link></div>
                <div className="footer-column"><strong>STUDIO</strong><Link href="/products">Projects</Link><Link href="/entertainment/stories">Stories</Link><Link href="/professional/articles">Articles</Link><Link href="/entertainment/creative-labs">Creative Labs</Link><Link href="/entertainment/store">Store</Link></div>
                <div className="footer-column"><strong>CONNECT</strong><Link href="/professional/contact">Contact</Link><Link href="/creator-tools">Creators</Link><Link href="/account">Account</Link></div>
              </div>
            </div>
            <div className="site-footer__bottom"><p>© {new Date().getFullYear()} Cryptic Design LLC. All rights reserved.</p><p><Link href="/privacy" className="hover:text-white">PRIVACY</Link> &nbsp; <AnalyticsPreferencesButton className="hover:text-white" /> &nbsp; ACCESSIBILITY &nbsp; <Link href="/terms" className="hover:text-white">TERMS</Link></p></div>
          </div>
        </footer>
        <FabMediaPlayer />
        </PlayerProvider>
        </AnalyticsProvider>
      </body>
    </html>
  );
}
