import { mediaInfo } from "@/lib/editorial";
import { delivery } from "@/lib/editorial-server";
import { mediaLink, mediaStoresReady, readMedia, type Side } from "@/lib/media-stores";
import { studioVideo, videoFolder } from "@/lib/video";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Long enough for a 90-minute video with pauses. The player asks for new links if they run out.
const LINK_SECONDS = 6 * 60 * 60;
const types: Record<string, string> = {
  m3u8: "application/vnd.apple.mpegurl",
  webp: "image/webp",
  vtt: "text/vtt; charset=utf-8",
  txt: "text/plain; charset=utf-8",
};

/** Members-only video. Each file is checked against the story the reader may open. */
export async function GET(request: Request) {
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, noarchive",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  const missing = () => new Response(null, { status: 404, headers });
  const query = new URL(request.url).searchParams;
  const file = query.get("file") ?? "";
  const id = query.get("id") ?? "";
  const match = id.match(studioVideo);
  if (!mediaStoresReady() || match?.[1] !== "members" || !/^(master\.m3u8|v[0-2]\.m3u8|poster\.webp|captions\.vtt|transcript\.txt)$/.test(file)) return missing();
  const [article] = await delivery(null, query.get("slug") ?? "");
  if (!article || String(article.revision) !== query.get("revision") || !mediaInfo(id) || !article.sections.some((s) => s.media.some((m) => m.id === id)))
    return missing();
  try {
    const folder = videoFolder(match[2]) + "/";
    const bytes = await readMedia("private", folder + file);
    if (!bytes) return missing();
    const type = types[file.split(".")[1]];
    if (!file.endsWith(".m3u8")) return new Response(bytes as BodyInit, { headers: { ...headers, "Content-Type": type } });
    let text = new TextDecoder().decode(bytes);
    if (file === "master.m3u8")
      text = text.replace(/^v[0-2]\.m3u8$/gm, (name) => {
        const next = new URLSearchParams(query);
        next.set("file", name);
        return "?" + next;
      });
    else {
      const asked = query.get("store");
      const only = asked === "primary" || asked === "backup" ? (asked as Side) : undefined;
      const video = folder + file.replace("m3u8", "mp4");
      const link = (only && (await mediaLink("private", video, LINK_SECONDS, undefined, only).catch(() => null))) || (await mediaLink("private", video, LINK_SECONDS));
      if (!link) return missing();
      text = text.replace(/^v[0-2]\.mp4$/gm, link).replace(/URI="v[0-2]\.mp4"/g, `URI="${link}"`);
    }
    return new Response(text, { headers: { ...headers, "Content-Type": type } });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
