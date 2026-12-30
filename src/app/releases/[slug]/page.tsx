import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import ReleaseCard from "@/components/ReleaseCard";
import StudioStories from "@/components/StudioStories";
import EditorialArticle from "@/components/EditorialArticle";
import { delivery } from "@/lib/editorial-server";
import { articlePath, leadMedia, mediaInfo } from "@/lib/editorial";
import { publicFile, publicPoster } from "@/lib/video";
import { siteStory } from "@/lib/site-stories";
import SaveButton from "@/components/SaveButton";
import { getProduct } from "@/lib/products";
import { resolveEntitlements } from "@/lib/membership";
import { getMembershipStore, membershipSandboxEnabled } from "@/lib/membership-store";
import { LANES, evaluateReleaseAccess, getRelease, publicReleases, releaseImage, releaseShareImage } from "@/lib/releases";
import { SANDBOX_SESSION_COOKIE, verifySandboxSession } from "@/lib/sandbox-session";
import { socialMetadata } from "@/lib/social-metadata";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const release = getRelease(slug);
  if (!release) {
    const [local]=await delivery(null,slug);
    const shipped=local?undefined:await siteStory(slug);
    const article=local??shipped;
    if(!article) return {};
    const url=articlePath(slug);
    const image=article.sections.find(s=>s.audience==="public")?.media.find(m=>mediaInfo(m.id)?.kind==="image");
    const src=image?("src" in image&&typeof image.src==="string"?image.src:"file" in image&&typeof image.file==="string"?publicFile(image.file):mediaInfo(image.id)?.src):publicPoster(leadMedia(article.sections)?.id);
    return {
      title:article.seoTitle||article.title,description:article.seoDescription||article.summary,
      alternates:{canonical:url},robots:shipped?{index:true,follow:true}:{index:false,follow:false,nocache:true},
      ...socialMetadata({title:article.socialTitle||article.title,description:article.socialDescription||article.summary,
        image:src||"/share.png",type:"article",url,publishedTime:article.publishedAt}),
    };
  }
  const url = `/releases/${release.slug}`;
  return {
    title: release.title,
    description: release.tagline,
    alternates: { canonical: url },
    ...socialMetadata({
      title: release.title,
      description: release.tagline,
      url,
      image: releaseShareImage(release),
      type: "article",
    }),
  };
}

export default async function ReleasePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const release = getRelease(slug);
  if (!release) {
    const [local]=await delivery(null,slug);
    const article=local??await siteStory(slug);
    if(!article) notFound();
    return <main className="shell page-stack"><EditorialArticle article={article} detail/><StudioStories title="More stories" except={article.slug} accent="cyan"/></main>;
  }

  const cookieStore = await cookies();
  const memberId = membershipSandboxEnabled()
    ? verifySandboxSession(cookieStore.get(SANDBOX_SESSION_COOKIE)?.value)
    : null;
  let entitlements: string[] = [];
  if (memberId) {
    const membership = await getMembershipStore().read();
    entitlements = resolveEntitlements(
      membership.subscriptions.filter((item) => item.memberId === memberId),
      membership.tiers,
    );
  }
  const access = evaluateReleaseAccess(release, { authenticated: Boolean(memberId), entitlements });

  const product = release.productSlug ? getProduct(release.productSlug) : undefined;
  const lanes = LANES.filter((lane) => release.lanes.includes(lane.slug));
  const related = publicReleases().filter((item) => item.slug !== release.slug && item.productSlug === release.productSlug);

  return (
    <main>
      <section className="visual-hero !min-h-[600px]">
        <div className="visual-hero__image"><Image src={releaseImage(release)} alt="" fill priority sizes="100vw" /></div>
        <div className="visual-hero__wash" />
        <div className="visual-hero__content">
          <div className="signal-rail text-[var(--cry-accent-magenta)]" />
          <span className="kicker">{release.kind} / {release.status.replace("-", " ")}</span>
          <h1 className="display-title">{release.title}</h1>
          <p>{release.tagline}</p>
          <div className="hero-actions">
            <SaveButton slug={release.slug} />
            {product && <Link href={`/products/${product.slug}?release=${release.slug}`} className="button">Explore {product.title}</Link>}
          </div>
        </div>
      </section>

      <div className="shell page-stack">
        <section className="feature-split">
          <div className="feature-split__image"><Image src={releaseImage(release)} alt="" fill sizes="(max-width:900px) 100vw, 60vw" /></div>
          <div className="feature-split__content">
            <span className="kicker">Selected release</span>
            <h2>{release.title}</h2>
            {access === "granted" ? <p>{release.description}</p> : (
              <div className="ui-empty">
                <p>{access === "account-required" ? "Start a local preview session to check member access." : "This release requires an active membership benefit."}</p>
                <Link href={access === "account-required" ? "/account/sign-in" : "/account/subscription"} className="text-accent-cyan hover:underline">
                  {access === "account-required" ? "Start preview session" : "View membership access"}
                </Link>
              </div>
            )}
            <div className="flex flex-wrap gap-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              {lanes.map((lane) => <span key={lane.slug} className="border border-border px-3 py-2">{lane.name}</span>)}
              <time dateTime={release.releasedAt} className="border border-border px-3 py-2">{release.status === "coming-soon" ? "Coming " : "Released "}{release.releasedAt}</time>
            </div>
          </div>
        </section>

        {product && <section className="panel grid gap-6 p-6 sm:p-8 lg:grid-cols-[1fr_auto] lg:items-center">
          <div><span className="kicker !text-[var(--cry-accent-magenta)]">Part of the {product.title} franchise</span><h2 className="section-title mt-2">Continue into the wider universe.</h2><p className="max-w-2xl text-muted-foreground">{product.summary}</p></div>
          <Link href={`/products/${product.slug}?release=${release.slug}`} className="button">View {product.title}</Link>
        </section>}

        {related.length > 0 && <section><div className="section-heading"><div><span className="kicker">Related releases</span><h2 className="section-title">More from {product?.title}</h2></div></div><div className="flex flex-wrap gap-4">{related.map((item) => <ReleaseCard key={item.slug} release={item} />)}</div></section>}

        <Link href="/entertainment" className="text-link">← Entertainment Hub</Link>
      </div>
    </main>
  );
}
