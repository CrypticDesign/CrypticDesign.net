import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rm, stat, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { bytesSource, listMedia, mediaSize, mediaStoresOnline, mediaStoresReady, readMedia, removeMedia, saveMedia, type Shelf } from "./media-stores.ts";
import type { Source } from "./object-store.ts";
import { clock, largestSize, LONGEST_SECONDS, readCaptions, rungs, SOURCE_TYPES, studioVideo, videoFolder, type VideoRecord, type Viewers } from "./video.ts";

export type Waiting = { name: string; bytes: number; captions: string | null; picture: string | null };
export type Job = {
  id: string; title: string; step: "checking" | "converting" | "saving" | "done" | "failed" | "stopped";
  percent: number; startedAt: string; error?: string; note?: string;
};
export type VideoInput = { file: string; title: string; description: string; credit: string; viewers: Viewers };

// Kept across hot reloads, so a running job is never lost from view.
const shared = globalThis as typeof globalThis & { cryVideoJob?: { job: Job; child?: ChildProcess; stop: boolean } };
const base = () => {
  const folder = process.env.MEDIA_INBOX_DIR;
  return process.env.NODE_ENV !== "production" && folder && path.isAbsolute(folder) ? folder : null;
};
export const videoInbox = base;
const tool = (name: "ffmpeg" | "ffprobe") => (process.env.FFMPEG_DIR ? path.join(process.env.FFMPEG_DIR, name) : name);

function run(name: "ffmpeg" | "ffprobe", args: string[], progress?: (line: string) => void) {
  return new Promise<string>((done, fail) => {
    const child = spawn(/* turbopackIgnore: true */ tool(name), args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    if (shared.cryVideoJob && progress) shared.cryVideoJob.child = child;
    let output = "";
    let errors = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (progress ? text.split("\n").forEach(progress) : (output += text)));
    child.stderr.setEncoding("utf8").on("data", (text: string) => (errors = (errors + text).slice(-2000)));
    child.on("error", () => fail(new Problem("The video converter isn’t installed on this computer.")));
    child.on("close", (code) => (code === 0 ? done(output) : fail(Error(name + " failed: " + errors.slice(-600)))));
  });
}
/** A message that is safe and useful to show as it is. */
class Problem extends Error {}
let converter = false;
export const converterReady = async () =>
  (converter ||= await run("ffmpeg", ["-hide_banner", "-version"]).then(() => run("ffprobe", ["-version"])).then(() => true, () => false));

const stem = (name: string) => name.slice(0, name.length - path.extname(name).length).toLowerCase();
const extension = (name: string) => path.extname(name).slice(1).toLowerCase();
export async function waitingVideos(): Promise<Waiting[]> {
  const folder = base();
  if (!folder) return [];
  await mkdir(folder, { recursive: true });
  const names = (await readdir(folder, { withFileTypes: true })).filter((f) => f.isFile() && !f.name.startsWith(".")).map((f) => f.name);
  const partner = (name: string, types: string[]) => names.find((other) => types.includes(extension(other)) && stem(other) === stem(name)) ?? null;
  return Promise.all(
    names.filter((name) => SOURCE_TYPES.includes(extension(name))).sort().map(async (name) => ({
      name,
      bytes: (await stat(path.join(folder, name))).size,
      captions: partner(name, ["vtt", "srt"]),
      picture: partner(name, ["jpg", "jpeg", "png", "webp"]),
    })),
  );
}

type Probe = { seconds: number; width: number; height: number; audio: boolean; rate: number };
async function probe(file: string): Promise<Probe> {
  const raw = await run("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", file]).catch((error) => {
    throw error instanceof Problem ? error : new Problem("This file can’t be opened as a video.");
  });
  const { streams = [], format = {} } = JSON.parse(raw);
  const video = streams.find((s: { codec_type: string; disposition?: { attached_pic?: number } }) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const seconds = Number(format.duration);
  if (!video || !(seconds > 0)) throw new Problem("This file has no video in it.");
  if (seconds > LONGEST_SECONDS) throw new Problem("This video is longer than 2 hours. Split it into parts.");
  if (["smpte2084", "arib-std-b67"].includes(video.color_transfer)) throw new Problem("This is an HDR video. Export a standard (SDR, Rec. 709) copy and try again.");
  const [sw, sh] = String(video.sample_aspect_ratio ?? "1:1").split(":").map(Number);
  let [width, height] = [video.width * (sw > 0 && sh > 0 ? sw / sh : 1), video.height];
  const turn = (video.side_data_list ?? []).find((d: { rotation?: number }) => typeof d.rotation === "number")?.rotation ?? 0;
  if (Math.abs(turn) % 180 === 90) [width, height] = [height, width];
  const [a, b] = String(video.avg_frame_rate).split("/").map(Number);
  return { seconds, width, height, audio: streams.some((s: { codec_type: string }) => s.codec_type === "audio"), rate: b ? a / b : 30 };
}

export const fileSource = (file: string, size: number): Source => ({
  size,
  async read(start, end) {
    const handle = await open(file);
    try {
      const bytes = Buffer.alloc(end - start);
      let at = 0;
      while (at < bytes.length) {
        const { bytesRead } = await handle.read(bytes, at, bytes.length - at, start + at);
        if (!bytesRead) throw Error("The file ended early");
        at += bytesRead;
      }
      return bytes;
    } finally {
      await handle.close();
    }
  },
});
const typeOf: Record<string, string> = {
  m3u8: "application/vnd.apple.mpegurl", mp4: "video/mp4", webp: "image/webp", vtt: "text/vtt; charset=utf-8", txt: "text/plain; charset=utf-8",
};
const recordKey = (id: string) => "video-records/" + id + ".json";
const shelfFor = (viewers: Viewers): Shelf => (viewers === "public" ? "public" : "private");

async function prepare(input: VideoInput, id: string) {
  const state = shared.cryVideoJob!;
  const { job } = state;
  const inbox = base()!;
  const work = path.join(inbox, ".working", id);
  const still = () => {
    if (state.stop) throw new Problem("Stopped.");
  };
  try {
    const waiting = (await waitingVideos()).find((v) => v.name === input.file);
    if (!waiting) throw new Problem("This file is no longer in the folder.");
    if (!waiting.captions) throw new Problem("Add captions first: a .vtt or .srt file with the same name as the video.");
    const file = path.join(inbox, waiting.name);
    const about = await probe(file);
    const captions = readCaptions(await readFile(path.join(inbox, waiting.captions), "utf8"), about.seconds);
    if ("error" in captions) throw new Problem(captions.error);
    const levels = rungs(about.width, about.height);
    const space = await statfs(inbox);
    // Test stores keep both copies on this computer too, so the work needs three times the room.
    const needed = largestSize(about.seconds, levels) * (mediaStoresOnline() ? 1 : 3) + 1024 ** 3;
    if (space.bavail * space.bsize < needed)
      throw new Problem(`This video could need up to ${Math.ceil(needed / 1024 ** 3)} GB of free space on this computer. Free up some space, then try again.`);
    still();
    await mkdir(work, { recursive: true });
    job.step = "converting";
    // A picture named like the video wins. Otherwise a frame from the first tenth is used.
    const picture = waiting.picture ? ["-i", path.join(inbox, waiting.picture)] : ["-ss", String(Math.min(about.seconds * 0.1, 300)), "-i", file];
    await run("ffmpeg", ["-hide_banner", "-v", "error", "-y", ...picture, "-frames:v", "1", "-vf", `scale='min(1920,iw)':-2`, "-map_metadata", "-1", "-c:v", "png", path.join(work, "poster.png")]);
    const { default: sharp } = await import("sharp");
    await writeFile(path.join(work, "poster.webp"), await sharp(path.join(work, "poster.png")).webp({ quality: 84 }).toBuffer());
    await rm(path.join(work, "poster.png"));
    await writeFile(path.join(work, "captions.vtt"), captions.vtt);
    await writeFile(path.join(work, "transcript.txt"), captions.transcript);
    const rate = Math.min(60, about.rate || 30);
    const split = `[0:v:0]fps=${rate.toFixed(3)},split=${levels.length}${levels.map((_, i) => `[s${i}]`).join("")};` +
      levels.map((r, i) => `[s${i}]scale=${r.width}:${r.height}:flags=lanczos,setsar=1,format=yuv420p[v${i}]`).join(";");
    await run("ffmpeg", [
      "-hide_banner", "-v", "error", "-y", "-nostdin", "-progress", "pipe:1", "-i", file, "-filter_complex", split,
      ...levels.flatMap((r, i) => [
        "-map", `[v${i}]`, ...(about.audio ? ["-map", "0:a:0"] : []),
        `-c:v:${i}`, "libx264", `-preset:v:${i}`, "veryfast", `-crf:v:${i}`, "21", `-maxrate:v:${i}`, r.video + "k", `-bufsize:v:${i}`, r.video * 2 + "k", `-profile:v:${i}`, "high",
        ...(about.audio ? [`-c:a:${i}`, "aac", `-b:a:${i}`, r.audio + "k", `-ac:a:${i}`, "2", `-ar:a:${i}`, "48000"] : []),
      ]),
      // Every level cuts at the same moments, so the player can change quality without a jump.
      "-force_key_frames", "expr:gte(t,n_forced*6)", "-sc_threshold", "0", "-map_metadata", "-1", "-map_chapters", "-1",
      "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_type", "fmp4", "-hls_flags", "single_file+independent_segments",
      "-var_stream_map", levels.map((_, i) => (about.audio ? `v:${i},a:${i}` : `v:${i}`)).join(" "),
      "-master_pl_name", "master.m3u8", "-hls_segment_filename", path.join(work, "v%v.mp4"), path.join(work, "v%v.m3u8"),
    ], (line) => {
      const at = line.match(/^out_time_us=(\d+)/);
      if (at) job.percent = Math.min(99, Math.floor((Number(at[1]) / 1e6 / about.seconds) * 100));
    });
    still();
    const names = (await readdir(work)).sort();
    const wanted = ["master.m3u8", "poster.webp", "captions.vtt", "transcript.txt", ...levels.flatMap((_, i) => [`v${i}.mp4`, `v${i}.m3u8`])];
    if (wanted.some((name) => !names.includes(name))) throw Error("Some files were not made: " + names.join(" "));
    job.step = "saving";
    job.percent = 0;
    const sizes = await Promise.all(wanted.map(async (name) => (await stat(path.join(work, name))).size));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    let sent = 0;
    // The main playlist goes last, so a half-saved video can never start.
    for (const name of [...wanted.slice(1), wanted[0]]) {
      still();
      const size = sizes[wanted.indexOf(name)];
      await saveMedia(shelfFor(input.viewers), videoFolder(id) + "/" + name, fileSource(path.join(work, name), size), typeOf[extension(name)], {
        both: true,
        progress: (bytes) => (job.percent = Math.min(99, Math.floor(((sent += bytes) / (total * 2)) * 100))),
      });
    }
    const record: VideoRecord = {
      id, viewers: input.viewers, title: input.title, description: input.description, credit: input.credit, seconds: Math.round(about.seconds),
      heights: levels.map((r) => Math.min(r.height, r.width)), bytes: total, source: waiting.name, preparedAt: new Date().toISOString(), removedAt: null,
    };
    await saveMedia("private", recordKey(id), bytesSource(Buffer.from(JSON.stringify(record))), "application/json", { both: true });
    Object.assign(job, { step: "done", percent: 100, note: `${clock(about.seconds)} at ${record.heights.map((h) => h + "p").join(", ")}` });
  } catch (error) {
    if (state.stop) Object.assign(job, { step: "stopped" });
    else {
      if (!(error instanceof Problem)) console.error("Video preparation:", error instanceof Error ? error.message : "failed");
      Object.assign(job, { step: "failed", error: error instanceof Problem ? error.message : "The video couldn’t be prepared. Try again. If it keeps failing, export it again as an MP4." });
    }
    // Files from a failed or stopped job are removed. The original in the folder is never touched.
    const shelf = shelfFor(input.viewers);
    await listMedia(shelf, videoFolder(id) + "/").then((left) => removeMedia(shelf, left.map((o) => o.key))).catch(() => {});
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

const busy = () => ["checking", "converting", "saving"].includes(shared.cryVideoJob?.job.step ?? "");
export const videoJob = () => shared.cryVideoJob?.job ?? null;
export async function startVideo(input: VideoInput): Promise<string | null> {
  if (!base() || !mediaStoresReady()) return "Video storage isn’t set up on this computer.";
  if (busy()) return "Another video is being prepared. Wait for it to finish.";
  const id = randomUUID();
  shared.cryVideoJob = { stop: false, job: { id, title: input.title, step: "checking", percent: 0, startedAt: new Date().toISOString() } };
  void prepare(input, id);
  return null;
}
export function stopVideo() {
  if (!busy()) return;
  shared.cryVideoJob!.stop = true;
  shared.cryVideoJob!.child?.kill();
}

export async function videoRecords(): Promise<VideoRecord[]> {
  if (!mediaStoresReady()) return [];
  const records = await Promise.all((await listMedia("private", "video-records/")).map(async ({ key }) => JSON.parse(Buffer.from((await readMedia("private", key)) ?? "null").toString()) as VideoRecord));
  return records.filter((r) => r && !r.removedAt).sort((a, b) => b.preparedAt.localeCompare(a.preparedAt));
}
/** True when a story can use the video now. */
export async function videoAvailable(media: string) {
  const match = media.match(studioVideo);
  if (!match || !mediaStoresReady()) return false;
  return Boolean(await mediaSize(shelfFor(match[1] as Viewers), videoFolder(match[2]) + "/master.m3u8").catch(() => null));
}
/** Takes the files off both stores. The record stays, marked as removed. */
export async function removeVideo(id: string) {
  const record = (await videoRecords()).find((r) => r.id === id);
  if (!record) return "This video was already removed.";
  const shelf = shelfFor(record.viewers);
  const files = (await listMedia(shelf, videoFolder(id) + "/")).map((o) => o.key);
  await removeMedia(shelf, files.sort((a) => (a.endsWith("/master.m3u8") ? -1 : 1)));
  await saveMedia("private", recordKey(id), bytesSource(Buffer.from(JSON.stringify({ ...record, removedAt: new Date().toISOString() }))), "application/json", { both: true });
  return null;
}
