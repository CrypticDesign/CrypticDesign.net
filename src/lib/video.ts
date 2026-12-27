/** Shared by the player, the story editor and video preparation. No server code here. */
export type Viewers = "public" | "members";
/** A prepared video says in its ID whether anyone may watch it, so the two can't be mixed up. */
export const studioVideo = /^stream:(public|members):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
export const studioVideoId = (viewers: Viewers, id: string) => `stream:${viewers}:${id}`;
export const videoFolder = (id: string) => "videos/" + id;
/** The address of a file in public media storage, for link previews on other sites. */
export function publicFile(file: string) {
  const address = process.env.NEXT_PUBLIC_MEDIA_PRIMARY_URL;
  return address ? `${address.replace(/\/$/, "")}/${file}` : undefined;
}
/** The still of a public video. */
export function publicPoster(media?: string) {
  const [, viewers, id] = media?.match(studioVideo) ?? [];
  return viewers === "public" ? publicFile(videoFolder(id) + "/poster.webp") : undefined;
}
export const VIDEO_FILES = ["master.m3u8", "poster.webp", "captions.vtt", "transcript.txt"] as const;

export type VideoRecord = {
  id: string;
  viewers: Viewers;
  title: string;
  description: string;
  credit: string;
  seconds: number;
  heights: number[];
  bytes: number;
  source: string;
  preparedAt: string;
  removedAt: string | null;
};
export const SOURCE_TYPES = ["mp4", "mov", "mkv", "m4v", "webm", "avi", "mxf"];
/** Planned for 90 minutes. The extra time covers credits and slightly longer cuts. */
export const LONGEST_SECONDS = 2 * 60 * 60;

export type Rung = { height: number; width: number; video: number; audio: number };
/** Up to three quality levels. A small video is never enlarged, and an in-between size keeps its full detail. */
export function rungs(width: number, height: number): Rung[] {
  const short = Math.min(width, height);
  const levels = [[1080, 5000, 192], [720, 2800, 128], [480, 1200, 96]].filter(([level]) => level <= short);
  if (!levels.length) levels.push([Math.max(2, short - (short % 2)), 1200, 96]);
  // For example, a 672-line video gets 672 and 480, not just 480.
  else if (short < 1080 && short > levels[0][0] * 1.1) levels.unshift([short - (short % 2), Math.round(5000 * (short / 1080) ** 1.4), 128]);
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return levels.map(([level, video, audio]) => {
    const scale = level / short;
    return { height: even(height * scale), width: even(width * scale), video, audio };
  });
}
/** The most space the finished files can take, in bytes. */
export const largestSize = (seconds: number, levels: Rung[]) =>
  Math.round(levels.reduce((sum, r) => sum + r.video + r.audio, 0) * 1.05 * 125 * seconds) + 5_000_000;

export const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds));
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
};

const stamp = /^(?:(\d{1,3}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/;
function time(value: string) {
  const match = value.match(stamp);
  return match ? Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000 : null;
}
const written = (seconds: number) => {
  const ms = Math.round(seconds * 1000);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, "0")}`;
};
/** Reads .vtt or .srt captions and writes clean .vtt with plain text only. The transcript comes from the same words. */
export function readCaptions(raw: string, seconds: number): { vtt: string; transcript: string } | { error: string } {
  const cues: { start: number; end: number; text: string }[] = [];
  for (const block of raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/.test(lines[0] ?? "") && !lines.some((line) => line.includes("-->"))) continue;
    const at = lines.findIndex((line) => line.includes("-->"));
    if (at < 0) {
      if (block.trim()) return { error: "The captions have text without a time. Check the file." };
      continue;
    }
    const [from, rest] = lines[at].split("-->");
    const start = time(from.trim());
    const end = time(rest.trim().split(/\s+/)[0]);
    if (start === null || end === null || end <= start) return { error: `The captions have a time that can’t be read: “${lines[at].trim().slice(0, 60)}”.` };
    const text = lines.slice(at + 1).map((line) => line.replace(/<[^>]*>/g, "").replace(/[<>\u0000-\u001f]/g, "").trim()).filter(Boolean).join("\n");
    if (text) cues.push({ start, end, text });
  }
  if (!cues.length) return { error: "The captions file has no captions." };
  cues.sort((a, b) => a.start - b.start);
  if (cues.at(-1)!.start > seconds + 1) return { error: "The captions run past the end of the video. Check that the two files belong together." };
  const plain = (text: string) => text.replace(/&(amp|lt|gt|nbsp);/g, (_, name: string) => ({ amp: "&", lt: "", gt: "", nbsp: " " })[name]!);
  const safe = (text: string) => text.replace(/&(?!(amp|lt|gt|nbsp|lrm|rlm);)/g, "&amp;").replace(/-->/g, "→");
  let transcript = "";
  let previous = 0;
  for (const cue of cues) {
    const line = plain(cue.text).replace(/\n/g, " ");
    // A pause of three seconds starts a new paragraph.
    transcript += (transcript ? (cue.start - previous >= 3 ? "\n\n" : " ") : "") + line;
    previous = cue.end;
  }
  return { vtt: "WEBVTT\n\n" + cues.map((c) => `${written(c.start)} --> ${written(c.end)}\n${safe(c.text)}\n`).join("\n"), transcript };
}
