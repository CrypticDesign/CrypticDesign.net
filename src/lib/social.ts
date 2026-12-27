export type Channel = "x" | "facebook";
export const CHANNELS: Record<Channel, string> = { x: "X", facebook: "Facebook" };
export const POST_LIMITS: Record<Channel, number> = { x: 280, facebook: 2000 };

/** Something public that can be posted. It never carries protected sections or studio fields. */
export type Postable = {
  kind: "story" | "release";
  id: string;
  slug: string;
  /** The page the post links to. A release can live on its product page. */
  path: string;
  title: string;
  summary: string;
  property: string | null;
  publicText: string;
  image: string;
  /** A public video whose still leads the card when the story has no picture. */
  poster?: string;
  revision: number | null;
  note: string;
};
export type SocialPost = {
  id: string;
  itemId: string | null;
  release: string | null;
  title: string;
  channel: Channel;
  url: string;
  revision: number | null;
  postedAt: string;
  removedAt: string | null;
  /** False when the page behind an active post is no longer public. */
  live: boolean;
};
export type Social = { origin: string; items: Postable[]; posts: SocialPost[] };

const site = "https://crypticdesign.net";
/** Posts link to the live site. Only a loopback address can replace it, for local tests. */
export function shareOrigin(value = process.env.EDITORIAL_SHARE_ORIGIN) {
  return value && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(value) ? value : site;
}

const link = /https?:\/\/[^\s]+/gi;
/** X counts every link as 23 and most non-Latin characters and emoji as 2. */
export function xLength(text: string) {
  let length = 0;
  const words = text.normalize("NFC").replace(link, () => {
    length += 23;
    return "";
  });
  for (const char of words) {
    const code = char.codePointAt(0)!;
    length +=
      code <= 4351 || (code >= 8192 && code <= 8205) || (code >= 8208 && code <= 8223) || (code >= 8242 && code <= 8247)
        ? 1
        : 2;
  }
  return length;
}
/** Length once the story link is added after the text. */
export const postLength = (channel: Channel, text: string, url: string) =>
  channel === "x" ? xLength(text) + 24 : Array.from(text).length + url.length + 2;

export function suggestPost(channel: Channel, item: Pick<Postable, "title" | "summary">, url: string) {
  const full = [item.title, item.summary].filter(Boolean).join("\n\n");
  if (postLength(channel, full, url) <= POST_LIMITS[channel]) return full;
  const words = full.split(/(?<=\s)/);
  while (words.length && postLength(channel, words.join("").trimEnd() + "…", url) > POST_LIMITS[channel]) words.pop();
  return words.join("").trimEnd() + "…";
}

/** X’s documented web intent. It fills the composer, and the person still presses Post. */
export const xComposer = (text: string, url: string) =>
  "https://x.com/intent/tweet?" + new URLSearchParams({ text, url }).toString().replace(/\+/g, "%20");
export const facebookText = (text: string, url: string) => text.trim() + "\n\n" + url;

/** Returns the address of one post without tracking parts, or null. */
export function postAddress(channel: string, value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  const host = url.hostname.replace(/^(www|m|mobile|web)\./, "");
  if (channel === "x") {
    const match = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})(?:\/|$)/);
    return match && ["x.com", "twitter.com"].includes(host) ? `https://x.com/${match[1]}/status/${match[2]}` : null;
  }
  if (channel !== "facebook" || host !== "facebook.com") return null;
  const path = url.pathname.replace(/\/$/, "");
  if (!/^(\/[A-Za-z0-9.]+\/(posts|videos)\/[\w.%/-]+|\/(reel|share)\/[\w/-]+|\/(permalink|story|photo)(\.php)?)$/.test(path))
    return null;
  const kept = new URLSearchParams();
  for (const key of ["story_fbid", "fbid", "id"]) {
    const id = url.searchParams.get(key);
    if (id && /^[\w-]{1,200}$/.test(id)) kept.set(key, id);
  }
  if (/^\/(permalink|story|photo)/.test(path) && !kept.has("story_fbid") && !kept.has("fbid")) return null;
  return "https://www.facebook.com" + path + (kept.size ? "?" + kept : "");
}

/** Words prepared for one channel. On X the extra parts are replies. On Facebook the second is the first comment. */
export type Plan = {
  id: string;
  itemId: string | null;
  release: string | null;
  property: string | null;
  title: string;
  channel: Channel;
  parts: string[];
  linkLast: boolean;
  tracked: boolean;
  plannedAt: string | null;
  status: "draft" | "approved" | "posted";
  version: number;
  approvedAt: string | null;
  updatedAt: string;
  postId: string | null;
  postUrl: string | null;
  postedAt: string | null;
  /** False when the page behind it is no longer public. */
  live: boolean;
  /** The story was published again after these words were approved. */
  changed: boolean;
};
export type Picture = { id: string; alt: string; credit: string };
export type Plans = { plans: Plan[]; pictures: Record<string, Picture[]> };
export type Words = Pick<Plan, "channel" | "parts" | "linkLast" | "tracked">;
export const MAX_PARTS: Record<Channel, number> = { x: 10, facebook: 2 };

/** The same page, with campaign names the site already counts. It never identifies a person. */
export function postLink(url: string, channel: Channel, tracked: boolean) {
  if (!tracked) return url;
  const link = new URL(url);
  link.searchParams.set("utm_source", channel);
  link.searchParams.set("utm_medium", "social");
  link.searchParams.set("utm_campaign", link.pathname.split("/").pop() || "site");
  return link.href;
}
const linkPart = (words: Words) => (words.linkLast ? words.parts.length - 1 : 0);
export const hasLink = (words: Words, index: number) => index === linkPart(words);
/** Length of one part, with the link when it goes there. */
export function partLength(words: Words, index: number, url: string) {
  const text = words.parts[index];
  if (hasLink(words, index)) return postLength(words.channel, text, postLink(url, words.channel, words.tracked));
  return words.channel === "x" ? xLength(text) : Array.from(text).length;
}
/** Exactly what goes into the box on the other site. */
export const partText = (words: Words, index: number, url: string) =>
  hasLink(words, index) ? [words.parts[index].trim(), postLink(url, words.channel, words.tracked)].filter(Boolean).join("\n\n") : words.parts[index].trim();

/** Opens X with this part filled in. A reply goes under the first post. */
export function xPart(words: Words, index: number, url: string, first?: string) {
  const query = new URLSearchParams({ text: words.parts[index].trim() });
  if (hasLink(words, index)) query.set("url", postLink(url, "x", words.tracked));
  const reply = first?.match(/\/status\/(\d+)$/)?.[1];
  if (index && reply) query.set("in_reply_to", reply);
  return "https://x.com/intent/tweet?" + query.toString().replace(/\+/g, "%20");
}

export type Check = { stop: boolean; text: string };
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
/** What a careful editor would catch. A stop blocks approval. The rest is advice. */
export function postChecks(words: Words, url: string, others: { parts: string[]; channel: Channel; status: string }[] = []): Check[] {
  const checks: Check[] = [];
  const name = (index: number) =>
    words.parts.length === 1 ? "This post" : index === 0 ? "The first post" : words.channel === "x" ? "Reply " + index : "The first comment";
  words.parts.forEach((text, index) => {
    if (!text.trim() && !(index && hasLink(words, index))) checks.push({ stop: true, text: name(index) + " has no words yet." });
    const over = partLength(words, index, url) - POST_LIMITS[words.channel];
    if (over > 0) checks.push({ stop: true, text: `${name(index)} is ${over} ${over === 1 ? "character" : "characters"} too long.` });
    const left = text.match(/\[[^\]\n]{3,}\]|\b(?:lorem ipsum|todo|tbd|tk|xxx)\b/i)?.[0];
    if (left) checks.push({ stop: true, text: `${name(index)} still has “${left}”. Replace it.` });
    if (/https?:\/\/\S+/i.test(text)) checks.push({ stop: false, text: name(index) + " has a link in the words. The story link is added for you." });
  });
  const all = words.parts.join("\n");
  const tags = all.match(/(^|\s)#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  if (tags > 2) checks.push({ stop: false, text: `${tags} hashtags can look like an advert. One or two is plenty.` });
  if (/\b(?:\p{Lu}{4,}\s+){2,}\p{Lu}{4,}\b/u.test(all)) checks.push({ stop: false, text: "Several words are in capitals, which can read as shouting." });
  if (others.some((other) => other.status === "posted" && other.channel === words.channel && plain(other.parts[0]) === plain(words.parts[0])))
    checks.push({ stop: true, text: `These exact words are already posted. ${CHANNELS[words.channel]} can reject a repeat, so change them.` });
  return checks;
}

/** Dates follow the studio's clock in Austin, wherever the browser is. */
export const STUDIO_ZONE = "America/Chicago";
const parts = (at: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: STUDIO_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
/** 2026-12-28T10:00, for a date field. */
export function studioTime(value: string | Date) {
  const p = parts(new Date(value));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export const studioDay = (value: string | Date) => studioTime(value).slice(0, 10);
/** The moment a studio clock shows this time. A time skipped in spring moves forward an hour. */
export function fromStudioTime(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const wanted = Date.parse(local + ":00Z");
  if (Number.isNaN(wanted)) return null;
  let at = wanted + 6 * 3600000;
  for (let i = 0; i < 2; i++) at += wanted - Date.parse(studioTime(new Date(at)) + ":00Z");
  return new Date(at).toISOString();
}
export const showTime = (value: string) =>
  new Date(value).toLocaleString("en-US", { timeZone: STUDIO_ZONE, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** Whole weeks around one month, Sunday first. */
export function monthDays(month: string): string[] {
  const first = new Date(month + "-01T12:00:00Z");
  const start = new Date(first);
  start.setUTCDate(1 - first.getUTCDay());
  const days: string[] = [];
  while (days.length < 42) {
    if (days.length && days.length % 7 === 0 && start.toISOString().slice(0, 7) > month) break;
    days.push(start.toISOString().slice(0, 10));
    start.setUTCDate(start.getUTCDate() + 1);
  }
  return days;
}
export function nextMonth(month: string, step: number) {
  const date = new Date(month + "-01T12:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + step);
  return date.toISOString().slice(0, 7);
}

/** A calendar file, so a phone can remind you when it is time to post. */
export function calendarFile(plans: Plan[], addressOf: (plan: Plan) => string | undefined, now = new Date()) {
  const stamp = (value: string | Date) => new Date(value).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const clean = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
  // Lines hold at most 75 bytes. A longer one continues after a space.
  const fold = (line: string) => {
    let out = "";
    let size = 0;
    for (const char of line) {
      const bytes = new TextEncoder().encode(char).length;
      if (size + bytes > 74) {
        out += "\r\n ";
        size = 1;
      }
      out += char;
      size += bytes;
    }
    return out;
  };
  const events = plans.flatMap((plan) => {
    const url = addressOf(plan);
    if (!plan.plannedAt || !url) return [];
    return [
      "BEGIN:VEVENT",
      `UID:${plan.id}@crypticdesign.net`,
      "DTSTAMP:" + stamp(now),
      "SEQUENCE:" + plan.version,
      "DTSTART:" + stamp(plan.plannedAt),
      "DURATION:PT15M",
      "SUMMARY:" + clean(`Post to ${CHANNELS[plan.channel]}: ${plan.title}`),
      "DESCRIPTION:" + clean(plan.parts.map((_, index) => partText(plan, index, url)).join("\n\n---\n\n")),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:" + clean(`Time to post to ${CHANNELS[plan.channel]}`),
      "TRIGGER:PT0M",
      "END:VALARM",
      "END:VEVENT",
    ];
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Cryptic Design//Social posts//EN", ...events, "END:VCALENDAR", ""].map(fold).join("\r\n");
}

/** Picture sizes for a post. */
export const SHAPES = {
  wide: { label: "Wide", size: [1600, 900] },
  square: { label: "Square", size: [1200, 1200] },
  tall: { label: "Tall", size: [1080, 1350] },
} as const;
export type Shape = keyof typeof SHAPES;
