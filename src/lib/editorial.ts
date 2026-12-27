import { resolveEntitlement, type EntitlementGrant } from "./entitlements.ts";
import { studioVideo, type Viewers } from "./video.ts";
import { RELEASES, isPubliclyRenderable, publicReleases } from "./releases.ts";

// One platform contract for the franchise readers and Command. Keys are persisted.
export const PROPERTIES: Record<string, string> = {
  singularis: "Singularis",
  lifa: "Lifa",
  "cryptic-signal": "Cryptic Signal",
};
export const DESTINATIONS: Record<string, string> = {
  "singularis.arcade": "Singularis Arcade",
  "singularis.video": "Singularis Video",
  "singularis.music": "Singularis Music",
  "singularis.communications": "Singularis Communications",
  community: "Community",
  myhome: "My Home",
};
export const PATHS: Record<string, string> = {
  "singularis.arcade": "/products/singularis#development",
  "singularis.video": "/entertainment/video?filter=singularis",
  "singularis.music": "/audio?filter=singularis",
  "singularis.communications": "/products/singularis#communications",
  community: "/community",
  myhome: "/",
};
export const TYPES = [
  "Development Diary",
  "Franchise announcement",
  "Development update",
  "Editorial article",
  "In-universe transmission",
  "Release communication",
  "Community announcement",
  "Participation opportunity",
  "Media update",
];
export const CLASSIFICATIONS = [
  "Game Design",
  "Technology",
  "Art Direction",
  "Animation and Cinematics",
  "Audio and Music",
  "Narrative and Worldbuilding",
  "Production",
];
export const AUDIENCES = ["public", "member", "insider", "creator"];
export const BENEFITS: Record<string, string> = {
  member: "release.member.access",
  insider: "release.premium.access",
  creator: "creator.studio.access",
};
export const REVIEW_BENEFIT = "creator.review.submit";
export const STATUSES = ["draft", "review", "approved", "committed", "published", "unpublished", "archived"];
export const CANON = ["WORKING", "EXPLORATORY", "CANON"];
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ASSETS: Record<
  string,
  { label: string; property: string; kind: "image" | "audio" | "video"; src?: string }
> = {
  "sin-orbital-ring": {
    label: "Orbital ring construction",
    property: "singularis",
    kind: "image",
    src: "/images/singularis/SIN_IMG_OrbitalRingConstruction_v01.webp",
  },
  "sin-launch-spectators": {
    label: "City launch spectators",
    property: "singularis",
    kind: "image",
    src: "/images/singularis/SIN_IMG_CityLaunchSpectators_v01.webp",
  },
  "sin-command-briefing": {
    label: "Command hall briefing",
    property: "singularis",
    kind: "image",
    src: "/images/singularis/SIN_IMG_CommandHallBriefing_v01.webp",
  },
  "sin-orbital-carrier": {
    label: "Orbital carrier and escort",
    property: "singularis",
    kind: "image",
    src: "/images/singularis/SIN_IMG_OrbitalCarrierAndEscort_v01.webp",
  },
  "sin-identity": {
    label: "Singularis network artwork",
    property: "singularis",
    kind: "image",
    src: "/images/singularis.png",
  },
  "sin-kyrie": {
    label: "Kyrie · audio sample",
    property: "singularis",
    kind: "audio",
    src: "/audio/sin-kyrie-of-a-dying-star-cabaret.mp3",
  },
  "sin-pulse-v10": { label: "Halcyon shield pulse · v10 capture", property: "singularis", kind: "image" },
  "sin-pulse-video-v10": { label: "Halcyon shield pulse · v10 clip", property: "singularis", kind: "video" },
};
export type MediaKind = "image" | "audio" | "video";
/** Creator assets are named by kind, asset and exact version. The server confirms each one. */
export const libraryMedia = /^(image|audio|video):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):([1-9]\d{0,5})$/;
export const libraryMediaId = (kind: string, id: string, number: number) => [kind, id, number].join(":");
export function mediaInfo(id: string): { label: string; kind: MediaKind; src?: string; library: boolean; viewers?: Viewers } | null {
  if (Object.hasOwn(ASSETS, id)) return { ...ASSETS[id], library: false };
  const video = id.match(studioVideo);
  if (video) return { label: "Studio video", kind: "video", library: false, viewers: video[1] as Viewers };
  const match = id.match(libraryMedia);
  return match && { label: "Creator " + match[1] + " · version " + match[3], kind: match[1] as MediaKind, library: true };
}
export type Media = { id: string; audience: string; alt: string; credit: string; transcript: string };
export type Document = {
  property: string;
  type: string;
  title: string;
  subtitle: string;
  slug: string;
  summary: string;
  author: string;
  classifications: string[];
  destinations: string[];
  variants: Record<string, string>;
  media: Media[];
  canon: string;
  disclosure: "pending" | "cleared";
  rights: "pending" | "owned";
  provenance: string;
  seoTitle: string;
  seoDescription: string;
  socialTitle: string;
  socialDescription: string;
  featured: boolean;
  relatedReleases: string[];
  relatedContent: string[];
};
export type Summary = {
  id: string;
  version: number;
  status: string;
  title: string;
  property: string;
  slug: string;
  type: string;
  author: string;
  updatedAt: string;
  publishedAt: string | null;
  liveRevision: number | null;
  revision: number;
  fromCreator: boolean;
  submittedAt: string | null;
  decision: "changes" | "declined" | null;
};
export type Item = Summary & { document: Document };
export type Revision = {
  revision: number;
  actor: string;
  createdAt: string;
  reason: string;
  destinations: string[];
  audiences: string[];
};
export type EditorialEvent = {
  id: string;
  action: string;
  actor: string;
  at: string;
  result: "success" | "failure";
  reason: string;
  revision: number | null;
  title: string;
};
export type Library = {
  items: Summary[];
  total: number;
  counts: Record<string, number>;
  distribution: Record<string, number>;
  recent: Summary[];
  submissions: Summary[];
  events: EditorialEvent[];
  grants: Record<string, string[]>;
  actor: string;
  expiresAt: string;
  recoveryKey: string;
};
export const FILTERS = [
  "q",
  "property",
  "type",
  "status",
  "classification",
  "destination",
  "audience",
  "author",
  "published",
  "modified",
  "origin",
  "event",
  "result",
] as const;
export type Filters = Partial<Record<(typeof FILTERS)[number], string>>;

export function emptyDocument(property = "singularis"): Document {
  return {
    property,
    type: TYPES[0],
    title: "",
    subtitle: "",
    slug: "",
    summary: "",
    author: "",
    classifications: [],
    destinations: [],
    variants: {},
    media: [],
    canon: "WORKING",
    disclosure: "pending",
    rights: "pending",
    provenance: "",
    seoTitle: "",
    seoDescription: "",
    socialTitle: "",
    socialDescription: "",
    featured: false,
    relatedReleases: [],
    relatedContent: [],
  };
}

export function destinationsFor(property: string) {
  return Object.keys(DESTINATIONS).filter((id) => !id.includes(".") || id.startsWith(property + "."));
}
/** The day a story went out, by the studio's clock in Austin and not by UTC. */
export const publishedDay = (value: string) =>
  new Date(value).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "America/Chicago" });

export function articlePath(slug: string) {
  return "/releases/" + slug;
}
export function stream(type: string) {
  if (type === "In-universe transmission") return "Franchise · Fiction";
  if (type === "Release communication") return "Release";
  return type.startsWith("Development") ? "Development" : "Franchise";
}

const plain = (value: unknown, limit = 200): value is string =>
  typeof value === "string" &&
  value.length <= limit &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const subset = (values: unknown, options: string[]) =>
  Array.isArray(values) && values.length === new Set(values).size && values.every((v) => options.includes(v));
// A starting point only. Writers can replace it, and validation still applies.
export function suggestSlug(title: string) {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-+|-+$/g, "");
}
export function safeLink(value: string) {
  if (!plain(value, 500) || /[\s\\]/.test(value)) return false;
  if (/^\/(?!\/)/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export type Block = {
  /** For media, `text` is the number in the writing, then the media ID once the story is put together. */
  kind: "heading" | "quote" | "paragraph" | "bullet" | "link" | "media";
  text: string;
  href?: string;
};
/** A line such as [Media 2] shows the second item in the Media list at that point in the story. */
export const mediaLine = /^\[media (\d{1,2})\]$/i;
export const mediaMark = (number: number) => `[Media ${number}]`;
/** Puts the line in once, on its own line after the paragraph that holds the cursor. */
export function placeLine(text: string, mark: string, at: number) {
  const end = text.indexOf("\n", at);
  const cut = end < 0 ? text.length : end;
  const clean = (part: string) => part.split("\n").filter((line) => line.trim().toLowerCase() !== mark.toLowerCase()).join("\n").replace(/\n{3,}/g, "\n\n");
  const [before, after] = [clean(text.slice(0, cut)).trimEnd(), clean(text.slice(cut)).trimStart()];
  return [before, mark, after].filter(Boolean).join("\n\n");
}
/** Takes one item out of a story and keeps the other [Media] lines pointing at the right items. */
export function withoutMedia(d: Pick<Document, "media" | "variants">, id: string) {
  const gone = d.media.findIndex((m) => m.id === id) + 1;
  if (!gone) return { media: d.media, variants: d.variants };
  const fix = (body: string) =>
    body
      .split("\n")
      .flatMap((line) => {
        const number = Number(line.trim().match(mediaLine)?.[1]);
        return !number || number < gone ? [line] : number === gone ? [] : [mediaMark(number - 1)];
      })
      .join("\n");
  return {
    media: d.media.filter((m) => m.id !== id),
    variants: Object.fromEntries(Object.entries(d.variants).map(([audience, body]) => [audience, fix(body)])),
  };
}
export function blocks(body: string): Block[] {
  return body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const link = line.match(/^\[([^\]]{1,150})\]\(([^\s]{1,500})\)$/);
      if (link && safeLink(link[2])) return { kind: "link", text: link[1], href: link[2] };
      const media = line.match(mediaLine);
      if (media) return { kind: "media", text: media[1] };
      if (line.startsWith("## ")) return { kind: "heading", text: line.slice(3) };
      if (line.startsWith("- ")) return { kind: "bullet", text: line.slice(2) };
      if (line.startsWith("❝ ")) return { kind: "quote", text: line.slice(2) };
      return { kind: "paragraph", text: line };
    });
}

// Storage admits incomplete drafts but never arbitrary attributes, markup, URLs or asset paths.
export function validDocument(value: unknown): value is Document {
  if (!record(value)) return false;
  const d = value as Document;
  const fields = Object.keys(emptyDocument());
  if (Object.keys(d).length !== fields.length || fields.some((key) => !Object.hasOwn(d, key))) return false;
  if (
    typeof d.property !== "string" ||
    !Object.hasOwn(PROPERTIES, d.property) ||
    !TYPES.includes(d.type) ||
    !CANON.includes(d.canon) ||
    !["pending", "cleared"].includes(d.disclosure) ||
    !["pending", "owned"].includes(d.rights) ||
    typeof d.featured !== "boolean" ||
    ![d.title, d.author, d.subtitle, d.seoTitle, d.socialTitle].every((v) => plain(v)) ||
    ![d.provenance, d.summary, d.seoDescription, d.socialDescription].every((v) => plain(v, 1200)) ||
    !plain(d.slug, 80) ||
    !slugPattern.test(d.slug) ||
    !d.title.trim() ||
    RELEASES.some((r) => r.slug === d.slug) ||
    !subset(d.destinations, destinationsFor(d.property)) ||
    !subset(d.classifications, CLASSIFICATIONS) ||
    !subset(
      d.relatedReleases,
      publicReleases()
        .filter((r) => r.productSlug === d.property)
        .map((r) => r.slug),
    ) ||
    !Array.isArray(d.relatedContent) ||
    d.relatedContent.length > 8 ||
    d.relatedContent.some((s) => !plain(s, 80) || !slugPattern.test(s) || s === d.slug) ||
    !record(d.variants) ||
    !subset(Object.keys(d.variants), AUDIENCES)
  )
    return false;
  for (const body of Object.values(d.variants)) {
    if (
      !plain(body, 30000) ||
      !body.trim() ||
      blocks(body).some((b) => b.kind === "paragraph" && /\]\(/.test(b.text))
    )
      return false;
  }
  if (!Array.isArray(d.media) || d.media.length > 8) return false;
  const ids = new Set<string>();
  for (const asset of d.media) {
    if (
      !record(asset) ||
      Object.keys(asset).sort().join() !== "alt,audience,credit,id,transcript" ||
      !plain(asset.id) ||
      !mediaInfo(asset.id) ||
      ids.has(asset.id) ||
      !AUDIENCES.includes(asset.audience) ||
      !plain(asset.credit) ||
      !plain(asset.alt, 500) ||
      !plain(asset.transcript, 3000)
    )
      return false;
    const entry = ASSETS[asset.id];
    const viewers = mediaInfo(asset.id)!.viewers;
    // A members-only video can't sit in a public section, and a public one can't pretend to be protected.
    if (viewers ? (viewers === "public") !== (asset.audience === "public") : entry ? entry.property !== d.property || Boolean(entry.src) !== (asset.audience === "public") : d.property !== "singularis")
      return false;
    ids.add(asset.id);
  }
  return true;
}

// Creator proposals can suggest audiences and placements. Clearance, featured
// placement and the studio's own media are reserved for the operator workflow.
export function validCreatorDraft(value: unknown): value is Document {
  return validDocument(value) && value.property === "singularis" &&
    value.rights === "pending" && value.disclosure === "pending" &&
    value.canon === "WORKING" && !value.featured && value.media.every((m) => libraryMedia.test(m.id)) &&
    !value.seoTitle && !value.seoDescription && !value.socialTitle &&
    !value.socialDescription && !value.relatedContent.length && !value.relatedReleases.length;
}

export function issues(d: Document, mode: "publication" | "proposal" = "publication"): string[] {
  const errors: string[] = [];
  if (!d.title.trim()) errors.push("Enter a title.");
  if (!slugPattern.test(d.slug) || d.slug.length > 80)
    errors.push("Use lowercase words separated by hyphens for the slug.");
  if (RELEASES.some((r) => r.slug === d.slug)) errors.push("This slug belongs to an existing release.");
  if (!d.summary.trim()) errors.push("Write a public summary.");
  if (!d.author.trim()) errors.push("Add the byline.");
  if (!d.destinations.length) errors.push("Select a destination.");
  if (!d.classifications.length) errors.push("Choose a classification.");
  if (!Object.keys(d.variants).length) errors.push("Add at least one article section.");
  if (mode === "proposal") {
    if (!d.provenance.trim()) errors.push("Describe your sources and permissions.");
    if (!validCreatorDraft(d) && !errors.length) errors.push("Check your text, links and proposed placements.");
  } else {
    if (d.rights !== "owned" || !d.provenance.trim())
      errors.push("Confirm studio ownership and record the source.");
    if (d.disclosure !== "cleared") errors.push("Check narrative disclosure for every audience.");
  }
  if (
    d.media.some(
      (m) =>
        !m.alt.trim() ||
        !m.credit.trim() ||
        !d.variants[m.audience] ||
        (mediaInfo(m.id)?.kind !== "image" && !mediaInfo(m.id)?.viewers && !m.transcript.trim()),
    )
  )
    errors.push("Match media to a written section and supply alt text, credit and any transcript.");
  const marks = Object.entries(d.variants).flatMap(([a, body]) => blocks(body).filter((b) => b.kind === "media").map((b) => ({ a, n: Number(b.text) })));
  if (new Set(marks.map((m) => m.n)).size !== marks.length || marks.some((m) => d.media[m.n - 1]?.audience !== m.a))
    errors.push("Check the [Media] lines. Each one needs a matching item in the same section, used once.");
  if (!validDocument(d) && !errors.length)
    errors.push("Check lengths, media and references. Use plain text and safe links on separate lines.");
  return errors;
}

export function hasEditorialGrant(memberId: string | null, grants: EntitlementGrant[], evaluatedAt: string, resource: string) {
  return resolveEntitlement(
        { memberId, resource, action: "read", evaluatedAt },
        grants.filter((g) => g.resource === resource && g.action === "read"),
      ).allowed;
}

export function permittedAudiences(memberId: string | null, grants: EntitlementGrant[], evaluatedAt: string) {
  return [
    "public",
    ...Object.keys(BENEFITS).filter((audience) => hasEditorialGrant(memberId, grants, evaluatedAt, BENEFITS[audience])),
  ];
}
export function project(d: Document, allowed: string[]) {
  const sections = AUDIENCES.filter((a) => d.variants[a] && allowed.includes(a)).map((a) => ({
    audience: a,
    // A line can only show media from its own section, so nothing protected is named by mistake.
    blocks: blocks(d.variants[a]).flatMap((block): Block[] => {
      if (block.kind !== "media") return [block];
      const item = d.media[Number(block.text) - 1];
      return item?.audience === a ? [{ kind: "media", text: item.id }] : [];
    }),
    media: d.media.filter((m) => m.audience === a),
  }));
  return {
    property: d.property,
    type: d.type,
    title: d.title,
    subtitle: d.subtitle,
    summary: d.summary,
    slug: d.slug,
    author: d.author,
    featured: d.featured,
    sections,
    relatedReleases: d.relatedReleases,
    relatedContent: d.relatedContent,
    locked: Object.keys(d.variants).length > sections.length,
  };
}
export type Article = ReturnType<typeof project>;
export function publishable(value: unknown): value is Document {
  return (
    validDocument(value) &&
    !issues(value).length &&
    isPubliclyRenderable({
      rights_status: value.rights === "owned" ? "owned" : "blocked-pending-review",
      visibility_status: "public",
      publication_status: "published",
      owner: value.author,
      approval_notes: value.provenance,
      last_reviewed: "",
    })
  );
}

/** The first public picture or video. Listings use it, so a story is never only words. */
export const leadMedia = <T extends { id: string }>(sections: { audience: string; media: T[] }[]) =>
  sections
    .find((section) => section.audience === "public")
    ?.media.find((asset) => mediaInfo(asset.id)?.kind === "image" || mediaInfo(asset.id)?.viewers === "public");
