import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.NODE_ENV === "development" && process.env.EDITORIAL_LOCAL_ENABLED === "true"
    ? { experimental: { serverComponentsHmrCache: false }, devIndicators: false }
    : {}),
  outputFileTracingIncludes: {
    "/games/singularis/[...assetPath]": [
      "./protected-experiences/singularis/**/*",
    ],
  },
  // Keep the live Turbopack preview isolated from `next build`; sharing
  // `.next` lets a production build delete development manifests mid-session.
  distDir: process.env.NODE_ENV === "development" ? process.env.NEXT_DEV_DIST || ".next-dev" : ".next",
  async redirects() {
    // Legacy /personal routes: Home itself is now the entertainment hub
    // (audience-first correction, 2026-07-10; tracked on CRY-255).
    return [
      { source: "/personal/library", destination: "/library", permanent: false },
      { source: "/personal/creative-labs", destination: "/entertainment", permanent: true },
      { source: "/personal/rooms", destination: "/entertainment", permanent: false },
      { source: "/personal/collections", destination: "/entertainment", permanent: false },
      { source: "/personal/:lane", destination: "/entertainment#public-releases", permanent: false },
      { source: "/personal", destination: "/", permanent: false },
      { source: "/worlds", destination: "/entertainment", permanent: true },
      { source: "/labs", destination: "/entertainment", permanent: true },
      // CRY-266: Creative Works is permanently retired. Sitemap v20 does not
      // retain Visual Studies as a canonical destination, so that legacy slug
      // resolves to the Entertainment front door instead of preserving a v18
      // detail-page assumption.
      { source: "/creative-works", destination: "/entertainment", permanent: true },
      { source: "/creative-works/visual-studies", destination: "/entertainment", permanent: true },
      { source: "/creative-works/singularis", destination: "/products/singularis", permanent: true },
      { source: "/creative-works/holistic-ux", destination: "/professional/articles", permanent: true },
      { source: "/creative-works/crypticdesign-net", destination: "/professional", permanent: true },
      // Preserve unknown inbound links without recreating the retired hierarchy.
      { source: "/creative-works/:slug*", destination: "/entertainment", permanent: true },
      // CRY-242 / CRY-416: Arcade is canonical under Sitemap v20. Preserve the
      // former Explore URL as an inbound compatibility path.
      { source: "/entertainment/explore", destination: "/entertainment/arcade", permanent: true },
      // CRY-417: Video is the audience-facing v20 label. Preserve the former
      // Cinema URL for inbound links without retaining duplicate content.
      { source: "/entertainment/cinema", destination: "/entertainment/video", permanent: true },
      // Public Releases is embedded in the Entertainment Overview. Preserve the
      // former index URL as an inbound compatibility path to that section.
      { source: "/releases", destination: "/entertainment#public-releases", permanent: true },
      // Singularis has one continuous playable destination. Preserve the old
      // release URL as an inbound link without keeping a duplicate page.
      {
        source: "/releases/singularis-vertical-slice",
        destination: "/products/singularis",
        permanent: true,
      },
      // CRY-344: legacy Squarespace routes → v18 destinations (matrix §7, approved 2026-07-20).
      { source: "/home", destination: "/", permanent: true },
      { source: "/aboutcrypticdesign", destination: "/professional", permanent: true },
      { source: "/services", destination: "/professional", permanent: true },
      { source: "/singularis", destination: "/products/singularis", permanent: true },
      { source: "/lifa", destination: "/products/lifa", permanent: true },
      { source: "/lifa-demo", destination: "/products/lifa", permanent: true },
      { source: "/lifa-progress-reports", destination: "/products/lifa", permanent: true },
      { source: "/lifa-progress-reports/:slug", destination: "/products/lifa", permanent: true },
      { source: "/soundwave", destination: "/products/cryptic-signal", permanent: true },
      { source: "/cryptic-academy", destination: "/professional/articles", permanent: true },
      { source: "/crypticcareers", destination: "/professional/inquiry", permanent: true },
      { source: "/contact", destination: "/professional/inquiry", permanent: true },
      { source: "/professional/contact", destination: "/professional/inquiry", permanent: true },
      { source: "/store", destination: "/entertainment/store", permanent: true },
      { source: "/store/:path*", destination: "/entertainment/store", permanent: true },
      { source: "/cart", destination: "/entertainment/store", permanent: true },
      { source: "/privacy-policy", destination: "/privacy", permanent: true },
      { source: "/portfolio", destination: "/professional", permanent: true },
      { source: "/portfolio/signal-systems", destination: "/audio", permanent: true },
      { source: "/portfolio/humankind", destination: "/professional/case-studies", permanent: true },
      { source: "/portfolio/robert-croft", destination: "/professional", permanent: true },
      { source: "/articles", destination: "/professional/articles", permanent: true },
      { source: "/articles/category/:path*", destination: "/professional/articles", permanent: true },
      { source: "/articles/tag/:path*", destination: "/professional/articles", permanent: true },
      // Legacy post that 404s on the live site (stale sitemap entry) — send to the index.
      {
        source: "/articles/player-psychology-game-design",
        destination: "/professional/articles",
        permanent: true,
      },
      { source: "/articles/:slug", destination: "/professional/articles/:slug", permanent: true },
    ];
  },
};

export default nextConfig;
