import { readFile } from "node:fs/promises";
import path from "node:path";
import { publicImage, type StoredFile } from "./creator-files";
import { ASSETS, articlePath, mediaInfo } from "./editorial";
import { openMedia, mediaStoresReady } from "./media-stores";
import { publicReleases, releaseDestination, releaseShareImage } from "./releases";
import { CHANNELS, MAX_PARTS, SHAPES, shareOrigin, type Plan, type Plans, type Postable, type Shape, type Social, type SocialPost } from "./social";
import { studioVideo, videoFolder } from "./video";

type Story = Omit<Postable, "kind" | "path" | "image" | "note"> & { media: string[] };
type Stored = Omit<SocialPost, "live"> & { live: boolean | null };

/** Releases anyone can open. Member-only releases are never offered. */
export const postableReleases = () => publicReleases().filter((release) => release.visibility_status === "public");

export function socialView(data: { items: Story[]; posts: Stored[] }): Social {
  const releases = postableReleases();
  return {
    origin: shareOrigin(),
    items: [
      ...data.items.map(({ media, ...story }): Postable => {
        const image = media.find((id) => Object.hasOwn(ASSETS, id) && ASSETS[id].kind === "image" && ASSETS[id].src);
        return { ...story, path: articlePath(story.slug), kind: "story", image: image ? ASSETS[image].src! : "/share.png", poster: image ? undefined : media.find((id) => id.match(studioVideo)?.[1] === "public"), note: "" };
      }),
      ...releases.map((release): Postable => ({
        kind: "release",
        id: release.slug,
        slug: release.slug,
        path: releaseDestination(release),
        title: release.title,
        summary: release.tagline,
        property: release.productSlug ?? null,
        publicText: release.description,
        image: releaseShareImage(release),
        revision: null,
        note: release.approval_notes,
      })),
    ],
    posts: data.posts.map((post) => ({
      ...post,
      live: post.release ? releases.some((release) => release.slug === post.release) : post.live === true,
    })),
  };
}

/** Asks the site whether visitors can open the page. A failed check never counts as live. */
export async function pageStatus(slug: string): Promise<"live" | "missing" | "unknown"> {
  const release = postableReleases().find((candidate) => candidate.slug === slug);
  const url = new URL(release ? releaseDestination(release) : articlePath(slug), shareOrigin());
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    await response.body?.cancel();
    const end = new URL(response.url);
    if (end.host.replace(/^www\./, "") !== url.host || end.pathname.replace(/\/$/, "") !== url.pathname) return "missing";
    return response.ok ? "live" : response.status === 404 || response.status === 410 ? "missing" : "unknown";
  } catch {
    return "unknown";
  }
}

type StoredPlan = Omit<Plan, "live"> & { live: boolean | null };
export function plansView(data: { plans: StoredPlan[]; pictures: Plans["pictures"] }): Plans {
  const releases = postableReleases();
  return {
    plans: data.plans.map((plan) => ({
      ...plan,
      live: plan.release ? releases.some((release) => release.slug === plan.release) : plan.live === true,
    })),
    pictures: Object.fromEntries(
      Object.entries(data.pictures).map(([id, list]) => [id, list.filter((item) => ["image", "video"].includes(mediaInfo(item.id)?.kind ?? "") && !item.id.startsWith("video:"))]),
    ),
  };
}

const words = (value: unknown): value is string => typeof value === "string" && value.length <= 5000 && !/[\x00-\x08\x0b-\x1f]/.test(value);
const moment = (value: unknown) => value === null || (typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value) && !Number.isNaN(Date.parse(value)));
const planFields: Record<string, string[]> = {
  plan_save: ["item", "release", "channel", "parts", "linkLast", "tracked", "plannedAt"],
  plan_time: ["plannedAt"],
  plan_approve: [],
  plan_reopen: [],
  plan_discard: [],
  plan_posted: ["url"],
};
/** Returns the command for the database, or null when any field is unexpected. */
export function planCommand(raw: Record<string, unknown>, isId: (value: unknown) => boolean) {
  const fields = Object.hasOwn(planFields, String(raw.action)) ? planFields[String(raw.action)] : null;
  if (!fields || Object.keys(raw).some((key) => !["action", "id", "requestId", "version", ...fields].includes(key))) return null;
  if (!isId(raw.id) || !isId(raw.requestId) || !Number.isInteger(raw.version) || Number(raw.version) < 0 || Number(raw.version) > 1000000) return null;
  if (fields.includes("plannedAt") && raw.plannedAt !== undefined && !moment(raw.plannedAt)) return null;
  if (raw.action !== "plan_save") return raw;
  const { item, release: slug, channel, parts, linkLast, tracked } = raw;
  const release = slug === undefined ? undefined : postableReleases().find((candidate) => candidate.slug === slug);
  // A new post names its story or release. A later save already belongs to one.
  if (raw.version === 0 && (item !== undefined) === Boolean(release)) return null;
  if ((item !== undefined && release) || (slug !== undefined && !release) || (item !== undefined && !isId(item))) return null;
  if (typeof channel !== "string" || !Object.hasOwn(CHANNELS, channel) || typeof linkLast !== "boolean" || typeof tracked !== "boolean") return null;
  if (!Array.isArray(parts) || !parts.length || parts.length > MAX_PARTS[channel as keyof typeof CHANNELS] || !parts.every(words)) return null;
  return { ...raw, ...(release && { title: release.title, property: release.productSlug ?? null }) };
}

/** One public picture, cut to a size that suits a post. Location and camera data are left out. */
export async function postPicture(id: string, shape: Shape, find: (media: string) => Promise<StoredFile | null>): Promise<Uint8Array | null> {
  const info = mediaInfo(id);
  let source: Uint8Array | null = null;
  if (info?.src && info.kind === "image") source = await readFile(path.join(process.cwd(), "public", info.src));
  else if (info?.viewers === "public" && mediaStoresReady()) {
    const poster = await openMedia("public", videoFolder(id.match(studioVideo)![2]) + "/poster.webp");
    source = poster && new Uint8Array(await poster.arrayBuffer());
  } else if (info?.library && info.kind === "image") {
    const file = await find(id);
    source = file && (await publicImage(file));
  }
  if (!source) return null;
  const { default: sharp } = await import("sharp");
  const [width, height] = SHAPES[shape].size;
  return sharp(source, { limitInputPixels: 80_000_000 }).resize(width, height, { fit: "cover", position: "attention" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}
