import { cache } from "react";
import { slugPattern, type Article, type Media } from "./editorial.ts";

/** One copy of a picture, and how many pixels wide it is. */
export type PictureSize = { file: string; width: number };

/** A public story on the live site. Written by Releases in Master Control, never by hand. */
export type SiteStory = Omit<Article, "sections"> & {
  sections: { audience: string; blocks: Article["sections"][number]["blocks"]; media: (Media & { src?: string; file?: string; sizes?: PictureSize[] })[] }[];
  destinations: string[];
  revision: number;
  publishedAt: string;
  seoTitle: string;
  seoDescription: string;
  socialTitle: string;
  socialDescription: string;
};

/** The list lives in public media storage, so adding or removing a story needs no site release. */
export const STORY_LIST = "stories/list.json";
/** How long, in seconds, a visitor may still see the previous list. */
const FRESH = 60;
let last: SiteStory[] | undefined;

export async function loadStories(): Promise<SiteStory[] | null> {
  // Written out in full, because the site's code replaces these two names when it is built.
  const addresses = [process.env.NEXT_PUBLIC_MEDIA_PRIMARY_URL, process.env.NEXT_PUBLIC_MEDIA_BACKUP_URL].filter(Boolean);
  if (!addresses.length) return [];
  for (const address of addresses) {
    try {
      const response = await fetch(address!.replace(/\/$/, "") + "/" + STORY_LIST, {
        signal: AbortSignal.timeout(4000),
        ...(process.env.NODE_ENV === "production" ? { next: { revalidate: FRESH } } : { cache: "no-store" as const }),
      });
      // A store that answers "not found" has no stories yet. That is an answer, not an outage.
      if (response.status === 404) return (last = []);
      const list: unknown = response.ok ? await response.json() : null;
      if (Array.isArray(list)) return (last = list.filter((story) => slugPattern.test(story?.slug) && Array.isArray(story.sections)));
    } catch {
      // Try the second store.
    }
  }
  return last ?? null;
}
const stories = cache(loadStories);

export async function siteStory(slug: string) {
  const all = await stories();
  // "Not found" would tell search engines that the story is gone, when only the storage is.
  if (!all) throw Error("Stories are unavailable");
  return all.find((story) => story.slug === slug);
}
/** Newest first. My Home is for signed-in members, so public stories never appear there. */
export const siteStories = async (destination?: string) =>
  ((await stories()) ?? [])
    .filter((story) => !destination || (destination !== "myhome" && story.destinations.includes(destination)))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
