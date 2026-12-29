import { createHash } from "node:crypto";
import { bytesSource, listMedia, mediaStoresReady, readMedia, removeMedia, saveMedia } from "./media-stores.ts";
import { videoAvailable } from "./video-prep.ts";
import { originalFile, publicImage, type StoredFile } from "./creator-files.ts";
import { fileExtension } from "./creator-library.ts";
import { AUDIENCES, blocks, mediaInfo, project, publishable, slugPattern, type Document } from "./editorial.ts";
import { STORY_LIST, type PictureSize, type SiteStory } from "./site-stories.ts";

const JSON_TYPE = "application/json";
/** Story files are kept by browsers for an hour, so a removed picture doesn't linger for a year. */
const HOUR = "public, max-age=3600";
const needsStorage = "Media storage isn’t set up. Check it under Connections.";
const oneStore = "One of the two media stores didn’t accept the change, so the site may show the old version. Check them under Connections, then try again.";

async function read(): Promise<SiteStory[]> {
  if (!mediaStoresReady()) return [];
  const raw = await readMedia("public", STORY_LIST);
  return raw ? JSON.parse(Buffer.from(raw).toString("utf8")) : [];
}
const write = (stories: SiteStory[]) =>
  saveMedia("public", STORY_LIST, bytesSource(Buffer.from(JSON.stringify(stories.sort((a, b) => a.slug.localeCompare(b.slug))))), JSON_TYPE, {
    both: true,
    cache: "no-cache",
  });
/** Deletes a story's files, except the ones it still uses. */
async function clean(slug: string, used: string[] = []) {
  const old = (await listMedia("public", `stories/${slug}/`)).map((o) => o.key).filter((key) => !used.includes(key));
  await removeMedia("public", old);
}
// One change at a time, so two exports can't overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>) {
  const next = queue.then(work, work);
  queue = next.catch(() => {});
  return next;
}

/** Copies for smaller screens, so a phone doesn't download the desktop picture. Moving pictures keep one size. */
async function smallerCopies(picture: Uint8Array) {
  const { default: sharp } = await import("sharp");
  const { width = 0, pages = 1 } = await sharp(picture).metadata();
  if (pages > 1) return { width: 0, copies: [] };
  const copies = [];
  for (const size of [640, 960, 1280])
    if (size < width) copies.push({ width: size, data: new Uint8Array(await sharp(picture).resize({ width: size }).webp({ quality: 86 }).toBuffer()) });
  return { width, copies };
}

export async function exportedStories() {
  return (await read()).map(({ slug, title, revision }) => ({ slug, title, revision }));
}

/** The public part of a story, and nothing that hints at the rest. */
export function publicStory(d: Document, revision: number, publishedAt: string) {
  const article = project(d, ["public"]);
  return {
    ...article,
    locked: false,
    relatedContent: [],
    destinations: d.destinations.filter((id) => id !== "myhome"),
    revision,
    publishedAt,
    seoTitle: d.seoTitle,
    seoDescription: d.seoDescription,
    socialTitle: d.socialTitle,
    socialDescription: d.socialDescription,
  };
}

/** Lines written only for members, insiders or creators must never reach the live site. */
export function protectedText(d: Document, story: object) {
  const shipped = JSON.stringify(story);
  const open = new Set(blocks(d.variants.public ?? "").map((block) => block.text));
  const hidden = AUDIENCES.slice(1).flatMap((audience) => [
    ...blocks(d.variants[audience] ?? "").map((block) => block.text),
    ...d.media.filter((m) => m.audience === audience).flatMap((m) => [m.id, m.transcript]),
  ]);
  return [...hidden, d.provenance].some(
    (text) => text.trim().length > 11 && !open.has(text) && shipped.includes(JSON.stringify(text).slice(1, -1)),
  );
}

/** Finds any whole sentence from a protected section, however it is spaced or capitalised. */
export function protectedWords(d: Document, text: string) {
  const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const open = plain([d.title, d.subtitle, d.summary, d.variants.public ?? ""].join(" "));
  const shared = plain(text);
  return AUDIENCES.slice(1)
    .flatMap((audience) => [...blocks(d.variants[audience] ?? "").map((block) => block.text), ...d.media.filter((m) => m.audience === audience).map((m) => m.transcript)])
    .flatMap((block) => block.split(/[.!?\n]+\s/))
    .map(plain)
    .some((sentence) => sentence.length > 19 && !open.includes(sentence) && shared.includes(sentence));
}

export function exportStory(
  source: { document: Document; revision: number; publishedAt: string },
  find: (media: string) => Promise<StoredFile | null>,
) {
  return exclusive(async (): Promise<string | null> => {
    const { document: d, revision, publishedAt } = source;
    if (!mediaStoresReady()) return needsStorage;
    if (!publishable(d) || !d.variants.public?.trim()) return "Only a published story with a Public section can go to the live site.";
    const story = publicStory(d, revision, publishedAt);
    if (protectedText(d, story)) return "Some protected text also appears in the public part. Edit the story, publish it and try again.";
    const uploads: { key: string; data: Uint8Array; type: string }[] = [];
    const sections: SiteStory["sections"] = [];
    for (const section of story.sections) {
      const media: SiteStory["sections"][number]["media"] = [];
      for (const item of section.media) {
        const info = mediaInfo(item.id);
        if (info?.src) {
          media.push({ ...item, src: info.src });
          continue;
        }
        if (info?.viewers) {
          if (info.viewers !== "public" || !(await videoAvailable(item.id))) return "The video in this story is unavailable. Check it under Assets and try again.";
          media.push(item);
          continue;
        }
        const file = info?.library ? await find(item.id) : null;
        if (!info || !file) return "A file in this story isn’t cleared for readers. Review its assets and try again.";
        const picture = info.kind === "image";
        const data = picture ? await publicImage(file) : await originalFile(file);
        const name = createHash("sha256").update(data).digest("hex").slice(0, 32);
        const key = `stories/${d.slug}/${name}.${picture ? "webp" : fileExtension(file.name)}`;
        uploads.push({ key, data, type: picture ? "image/webp" : file.mime });
        const { width, copies } = picture ? await smallerCopies(data) : { width: 0, copies: [] };
        const sizes: PictureSize[] = copies.map((copy) => {
          const small = `stories/${d.slug}/${name}-${copy.width}.webp`;
          uploads.push({ key: small, data: copy.data, type: "image/webp" });
          return { file: small, width: copy.width };
        });
        media.push({ ...item, file: key, ...(sizes.length && { sizes: [...sizes, { file: key, width }] }) });
      }
      sections.push({ ...section, media });
    }
    try {
      // The files go first, so the site never lists a story whose pictures are missing.
      for (const { key, data, type } of uploads) await saveMedia("public", key, bytesSource(data), type, { both: true, cache: HOUR });
      await write([...(await read()).filter((item) => item.slug !== d.slug), { ...story, sections }]);
    } catch {
      return oneStore;
    }
    // Leftover files from an older version do no harm, and the next change tries again.
    await clean(d.slug, uploads.map(({ key }) => key)).catch(() => {});
    return null;
  });
}

export const removeStory = (slug: string) =>
  exclusive(async (): Promise<string | null> => {
    if (!slugPattern.test(slug)) return "That story can’t be found.";
    if (!mediaStoresReady()) return needsStorage;
    try {
      await write((await read()).filter((item) => item.slug !== slug));
      await clean(slug);
      return null;
    } catch {
      return oneStore;
    }
  });
