import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { cleanFileName, detectFile, FILE_LIMIT, PART_SIZE, type AssetKind } from "./creator-library.ts";
import { creatorStudioEnabled } from "./creator-studio.ts";
import { bytesSource, listMedia, mediaLink, mediaStoresReady, openMedia, readMedia, removeMedia, saveMedia, uploadLinks } from "./media-stores.ts";

export type StoredFile = { hash: string; mime: string; name: string; bytes: number };

/** Files stay in one private folder on this computer, or in two private media stores when both are set up. */
function root() {
  const folder = process.env.CREATOR_FILES_DIR;
  return process.env.NODE_ENV !== "production" && folder && path.isAbsolute(folder) ? folder : null;
}
const hosted = mediaStoresReady;
// Creator files on the live site still need their own approval, wherever they are kept.
export const creatorLibraryEnabled = () =>
  creatorStudioEnabled() && process.env.NODE_ENV !== "production" && (hosted() || root() !== null);
function folder(...parts: string[]) {
  const base = root();
  if (!base) throw Error("Creator files are unavailable");
  return path.join(base, ...parts);
}
const fileKey = (hash: string) => {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw Error("Invalid file");
  return ["files", hash.slice(0, 2), hash].join("/");
};
const stored = (hash: string) => folder(...fileKey(hash).split("/"));
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
function uploadKey(actor: string, upload = "") {
  if (!uuid.test(actor) || (upload && !uuid.test(upload))) throw Error("Invalid upload");
  return ["uploads", actor, upload].join("/");
}
const uploadFolder = (actor: string, upload = "") => folder(...uploadKey(actor, upload).split("/"));

/** Links that let the browser send each part straight to storage. Without media stores, the parts come here instead. */
export async function startUpload(actor: string, upload: string, bytes: number): Promise<{ links: string[] | null } | null> {
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > FILE_LIMIT) return null;
  if (!hosted()) return { links: null };
  const mine = await listMedia("private", uploadKey(actor));
  const old = mine.filter((o) => Date.now() - Date.parse(o.modified) > 24 * 60 * 60 * 1000);
  if (old.length) await removeMedia("private", old.map((o) => o.key)).catch(() => {});
  const active = new Set(mine.filter((o) => !old.includes(o)).map((o) => o.key.split("/")[2]));
  if (active.size >= 5 && !active.has(upload)) return null;
  const prefix = uploadKey(actor, upload) + "/";
  return {
    links: await uploadLinks(
      Array.from({ length: Math.ceil(bytes / PART_SIZE) }, (_, i) => ({ key: prefix + i, length: Math.min(PART_SIZE, bytes - i * PART_SIZE) })),
    ),
  };
}

/** Uploads arrive in small parts, so a large file never has to fit in one request. */
export async function savePart(actor: string, upload: string, part: number, bytes: Uint8Array) {
  if (part < 0 || part >= FILE_LIMIT / PART_SIZE || !bytes.length || bytes.length > PART_SIZE) return false;
  const mine = uploadFolder(actor);
  await mkdir(mine, { recursive: true });
  let active = 0;
  for (const name of await readdir(mine)) {
    const age = Date.now() - (await stat(path.join(mine, name)).catch(() => ({ mtimeMs: 0 }))).mtimeMs;
    if (age > 24 * 60 * 60 * 1000) await rm(path.join(mine, name), { recursive: true, force: true });
    else if (name !== upload) active++;
  }
  if (active >= 5) return false;
  const target = uploadFolder(actor, upload);
  await mkdir(target, { recursive: true });
  await writeFile(path.join(target, String(part)), bytes);
  return true;
}

export async function finishUpload(actor: string, upload: string, parts: number, fileName: string):
  Promise<{ file: StoredFile; kind: AssetKind } | { error: string }> {
  const prefix = uploadKey(actor, upload) + "/";
  const source = hosted() ? await mkdtemp(path.join(os.tmpdir(), "creator-upload-")) : uploadFolder(actor, upload);
  const joined = path.join(source, "joined");
  try {
    if (!Number.isInteger(parts) || parts < 1 || parts > Math.ceil(FILE_LIMIT / PART_SIZE)) return { error: "Choose the file again." };
    const hash = createHash("sha256");
    let bytes = 0;
    await rm(joined, { force: true });
    for (let part = 0; part < parts; part++) {
      const chunk = await (hosted() ? readMedia("private", prefix + part) : readFile(path.join(source, String(part))).catch(() => null));
      if (!chunk) return { error: "The upload was interrupted. Choose the file again." };
      bytes += chunk.length;
      if (bytes > FILE_LIMIT) return { error: "Files can be up to 50 MB." };
      hash.update(chunk);
      await appendFile(joined, chunk);
    }
    const handle = await open(joined);
    const head = Buffer.alloc(Math.min(bytes, 4096));
    await handle.read(head, 0, head.length, 0);
    await handle.close();
    const name = cleanFileName(fileName);
    const type = detectFile(name, head);
    if (!type) return { error: "This file type isn’t supported, or the file doesn’t match its name." };
    if (type.kind === "image" && !(await webImage(joined).catch(() => null)))
      return { error: "This image can’t be opened. Save it again and retry." };
    const digest = hash.digest("hex");
    const file = { hash: digest, mime: type.mime, name, bytes };
    if (hosted()) {
      await saveMedia("private", fileKey(digest), bytesSource(await readFile(joined)), "application/octet-stream");
      if (type.kind === "image") await publicImage(file);
      return { file, kind: type.kind };
    }
    const target = stored(digest);
    await mkdir(path.dirname(target), { recursive: true });
    // The name is the content. An identical file is already safe.
    if (!(await stat(target).catch(() => null))) await rename(joined, target);
    return { file, kind: type.kind };
  } finally {
    await rm(source, { recursive: true, force: true });
    if (hosted())
      await listMedia("private", prefix).then((left) => removeMedia("private", left.map((o) => o.key))).catch(() => {});
  }
}

/** A smaller copy for screens. It leaves out location and camera data stored in the original. */
async function webImage(file: string | Uint8Array) {
  const { default: sharp } = await import("sharp");
  return sharp(file, { animated: true, limitInputPixels: 80_000_000 })
    .rotate()
    .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 86 })
    .toBuffer();
}
export async function publicImage(file: StoredFile): Promise<Uint8Array> {
  if (hosted()) {
    const key = "web/" + fileKey(file.hash).split("/")[2] + ".webp";
    const ready = await readMedia("private", key);
    if (ready) return ready;
    const image = await webImage(await originalFile(file));
    await saveMedia("private", key, bytesSource(image), "image/webp");
    return image;
  }
  const target = folder("web", file.hash + ".webp");
  const ready = await readFile(target).catch(() => null);
  if (ready) return ready;
  const image = await webImage(stored(file.hash));
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = target + "." + randomUUID();
  await writeFile(temporary, image);
  await rename(temporary, target);
  return image;
}
export async function originalFile(file: StoredFile): Promise<Uint8Array> {
  if (!hosted()) return readFile(stored(file.hash));
  const bytes = await readMedia("private", fileKey(file.hash));
  if (!bytes) throw Error("File unavailable");
  return bytes;
}

/**
 * `direct` sends the browser to a private link that expires, so large files don't pass through the site.
 * Master Control never uses it, because its page may only read from its own address.
 */
export async function fileResponse(file: StoredFile, request: Request, download = false, direct = false) {
  const headers: Record<string, string> = {
    "Cache-Control": "private, no-store, max-age=0",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Robots-Tag": "noindex, noarchive",
  };
  try {
    if (!download && file.mime.startsWith("image/"))
      return new Response(new Uint8Array(await publicImage(file)), { headers: { ...headers, "Content-Type": "image/webp" } });
    const source = hosted() ? "" : stored(file.hash);
    const size = source ? (await stat(source)).size : file.bytes;
    const inline = !download && /^(audio|video)\//.test(file.mime);
    headers["Content-Type"] = inline ? file.mime : "application/octet-stream";
    if (!inline) headers["Content-Disposition"] = "attachment; filename*=UTF-8''" + encodeURIComponent(file.name);
    if (direct && hosted()) {
      const link = await mediaLink("private", fileKey(file.hash), inline ? 6 * 60 * 60 : 300, {
        "response-content-type": headers["Content-Type"],
        ...(!inline && { "response-content-disposition": headers["Content-Disposition"] }),
      });
      if (!link) return new Response(null, { status: 404, headers });
      return new Response(null, { status: 302, headers: { ...headers, Location: link } });
    }
    headers["Accept-Ranges"] = "bytes";
    // Players ask for part of a file to move through it.
    const range = request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
    let start = 0;
    let end = size - 1;
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
      if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
      headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    }
    headers["Content-Length"] = String(end - start + 1);
    const status = headers["Content-Range"] ? 206 : 200;
    if (!source) {
      const body = (await openMedia("private", fileKey(file.hash), [start, end]))?.body;
      return body ? new Response(body, { status, headers }) : new Response(null, { status: 404, headers });
    }
    return new Response(Readable.toWeb(createReadStream(source, { start, end })) as ReadableStream, {
      status,
      headers,
    });
  } catch {
    return new Response(null, { status: 404, headers });
  }
}
