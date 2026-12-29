import { allArticles } from "@/lib/articles";
import { publicProducts } from "@/lib/products";
import { publicReleases, releaseDestination } from "@/lib/releases";
import { publicServices } from "@/lib/services";
import type { PublicSearchRecord } from "@/lib/search-contract";
import type { SiteStory } from "@/lib/site-stories";

function byTitle(a: PublicSearchRecord, b: PublicSearchRecord): number {
  return a.title.localeCompare(b.title);
}

/** Every public word of a story, once each, so people can search for a name they remember. */
function storyWords(story: SiteStory): string[] {
  const text = story.sections
    .filter((section) => section.audience === "public")
    .flatMap((section) => section.blocks.filter((block) => block.kind !== "media").map((block) => block.text))
    .join(" ");
  return [...new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [])];
}

export function publicSearchIndex(publicStories: readonly SiteStory[] = []): PublicSearchRecord[] {
  const stories: PublicSearchRecord[] = publicStories.map((story) => ({
    id: `story:${story.slug}`,
    category: "story",
    title: story.title,
    summary: story.summary,
    href: `/releases/${story.slug}`,
    keywords: [story.property, story.type, story.author, "news", ...storyWords(story)],
    availability: "available",
    access: "public",
  }));

  const releases: PublicSearchRecord[] = publicReleases()
    .filter((release) => release.visibility_status === "public")
    .map((release) => ({
      id: `release:${release.slug}`,
      category: "release",
      title: release.title,
      summary: release.tagline,
      href: releaseDestination(release),
      keywords: [release.kind, ...release.lanes, release.project ?? "", release.productSlug ?? ""],
      availability: release.status === "released" && release.publication_status === "published" ? "available" : "preview",
      access: "public",
    }));

  const worlds: PublicSearchRecord[] = publicProducts()
    .filter((product) => product.visibility_status === "public")
    .map((product) => ({
      id: `world:${product.slug}`,
      category: "world",
      title: product.title,
      summary: product.summary,
      href: `/products/${product.slug}`,
      keywords: [product.status, "world", "product", "franchise"],
      availability: product.status === "active" && product.publication_status === "published" ? "available" : "preview",
      access: "public",
    }));

  const articles: PublicSearchRecord[] = allArticles().map((article) => ({
    id: `article:${article.slug}`,
    category: "article",
    title: article.title,
    summary: article.description,
    href: `/professional/articles/${article.slug}`,
    keywords: [...article.categories, ...article.tags],
    availability: "available",
    access: "public",
  }));

  const services: PublicSearchRecord[] = publicServices()
    .filter((service) => service.visibility_status === "public")
    .map((service) => ({
      id: `service:${service.slug}`,
      category: "service",
      title: service.title,
      summary: service.summary,
      href: `/professional/${service.slug}`,
      keywords: [...service.capabilities, ...service.engagements],
      availability: "available",
      access: "public",
    }));

  return [...stories, ...releases, ...worlds, ...articles, ...services].sort(byTitle);
}
