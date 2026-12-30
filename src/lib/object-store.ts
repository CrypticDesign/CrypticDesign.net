import { createHash, createHmac } from "node:crypto";

/** Any service that speaks the S3 language, such as Cloudflare R2 or Backblaze B2. */
export type ObjectStore = { endpoint: string; region: string; keyId: string; secret: string };
export type StoredObject = { key: string; size: number; modified: string };
export type Source = { size: number; read: (start: number, end: number) => Promise<Uint8Array> };
type Method = "GET" | "HEAD" | "PUT" | "POST" | "DELETE";

const PART = 64 * 1024 * 1024;
const encode = (value: string) =>
  encodeURIComponent(value).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value).digest();

/** A link that works for one action on one file, until it expires (AWS Signature Version 4). */
export function signedLink(
  store: ObjectStore,
  method: Method,
  bucket: string,
  key: string,
  options: { seconds?: number; query?: Record<string, string>; length?: number; now?: Date } = {},
) {
  const { seconds = 900, query = {}, length, now = new Date() } = options;
  const base = new URL(store.endpoint);
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const scope = [time.slice(0, 8), store.region, "s3", "aws4_request"].join("/");
  // A signed length stops a browser from sending a different amount than it asked for.
  const headers = { ...(length !== undefined && { "content-length": String(length) }), host: base.host };
  const signed = Object.keys(headers).join(";");
  const path = "/" + [bucket, ...key.split("/")].filter((part, i) => i > 0 || part).map(encode).join("/").replace(/\/$/, "");
  const search = Object.entries({
    ...query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": store.keyId + "/" + scope,
    "X-Amz-Date": time,
    "X-Amz-Expires": String(seconds),
    "X-Amz-SignedHeaders": signed,
  })
    .map(([name, value]) => [encode(name), encode(value)])
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map((pair) => pair.join("="))
    .join("&");
  const lines = Object.entries(headers).map(([name, value]) => name + ":" + value + "\n").join("");
  const request = [method, path, search, lines, signed, "UNSIGNED-PAYLOAD"].join("\n");
  const text = ["AWS4-HMAC-SHA256", time, scope, createHash("sha256").update(request).digest("hex")].join("\n");
  const signing = [store.region, "s3", "aws4_request"].reduce<Buffer>((k, v) => hmac(k, v), hmac("AWS4" + store.secret, time.slice(0, 8)));
  return `${base.origin}${path}?${search}&X-Amz-Signature=${hmac(signing, text).toString("hex")}`;
}

const md5 = (bytes: Uint8Array) => createHash("md5").update(bytes).digest("base64");
const field = (xml: string, name: string) =>
  xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1].replace(/&(amp|lt|gt|quot|apos|#\d+);/g, (_, code: string) =>
    code[0] === "#" ? String.fromCodePoint(Number(code.slice(1))) : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[code]!,
  );

async function send(
  store: ObjectStore, method: Method, bucket: string, key: string,
  { query, body, headers, timeout = 30_000 }: { query?: Record<string, string>; body?: Uint8Array | string; headers?: Record<string, string>; timeout?: number } = {},
) {
  return fetch(signedLink(store, method, bucket, key, { query }), {
    // R2 zips text on the way out and leaves out its size. Asking for the file as stored keeps the size.
    method, headers: { "Accept-Encoding": "identity", ...headers }, body: body as BodyInit | undefined, cache: "no-store", signal: AbortSignal.timeout(timeout),
  });
}
/** Storage services ask callers to wait and try again when they are busy. */
const pause = (attempt: number) => new Promise((done) => setTimeout(done, 400 * 2 ** (attempt - 1)));
async function must(work: () => Promise<Response>, tries = 5): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const response = await work().catch(() => null);
    if (response?.ok) return response;
    await response?.body?.cancel();
    if (attempt >= tries || (response && response.status < 500 && ![408, 429].includes(response.status)))
      throw Error("Storage refused the request" + (response ? " (" + response.status + ")" : ""));
    await pause(attempt);
  }
}

export async function headObject(store: ObjectStore, bucket: string, key: string, timeout = 5000): Promise<number | null> {
  const response = await send(store, "HEAD", bucket, key, { timeout });
  if (response.status === 404) return null;
  if (!response.ok) throw Error("Storage refused the request (" + response.status + ")");
  return Number(response.headers.get("content-length"));
}
export async function getObject(store: ObjectStore, bucket: string, key: string, range?: [number, number]) {
  const headers = range && { Range: `bytes=${range[0]}-${range[1]}` };
  const response = await send(store, "GET", bucket, key, { headers, timeout: 300_000 });
  if (response.status === 404) return null;
  if (!response.ok) throw Error("Storage refused the request (" + response.status + ")");
  return response;
}
export const deleteObject = (store: ObjectStore, bucket: string, key: string) => must(() => send(store, "DELETE", bucket, key));

/** The service compares each piece with its checksum, so a damaged upload is refused. */
export async function putObject(
  store: ObjectStore, bucket: string, key: string, source: Source,
  { type, cache = "private, no-store", progress }: { type: string; cache?: string; progress?: (bytes: number) => void },
) {
  const about = { "Content-Type": type, "Cache-Control": cache };
  if (source.size <= PART) {
    const body = await source.read(0, source.size);
    await must(() => send(store, "PUT", bucket, key, { body, headers: { ...about, "Content-MD5": md5(body) }, timeout: 600_000 }));
    progress?.(source.size);
  } else {
    const started = await (await must(() => send(store, "POST", bucket, key, { query: { uploads: "" }, headers: about }))).text();
    const uploadId = field(started, "UploadId");
    if (!uploadId) throw Error("Storage did not start the upload");
    try {
      const tags: string[] = [];
      let next = 0;
      const total = Math.ceil(source.size / PART);
      const worker = async () => {
        while (next < total) {
          const part = next++;
          const body = await source.read(part * PART, Math.min(source.size, (part + 1) * PART));
          const sent = await must(() =>
            send(store, "PUT", bucket, key, {
              query: { partNumber: String(part + 1), uploadId }, body, headers: { "Content-MD5": md5(body) }, timeout: 900_000,
            }),
          );
          tags[part] = sent.headers.get("etag") ?? "";
          progress?.(body.length);
        }
      };
      await Promise.all([worker(), worker()]);
      const list = tags.map((tag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${tag.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</ETag></Part>`);
      const body = `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${list.join("")}</CompleteMultipartUpload>`;
      const finished = await (await must(() => send(store, "POST", bucket, key, { query: { uploadId }, body, timeout: 300_000 }))).text();
      // This step can answer "200 OK" and still carry an error.
      if (finished.includes("<Error>")) throw Error("Storage could not join the upload");
    } catch (error) {
      await send(store, "DELETE", bucket, key, { query: { uploadId } }).catch(() => {});
      throw error;
    }
  }
  for (let attempt = 1; ; attempt++) {
    const size = await headObject(store, bucket, key, 30_000).catch((error: Error) => error);
    if (size === source.size) return;
    if (attempt >= 5) throw size instanceof Error ? size : Error("The stored file is incomplete");
    await pause(attempt);
  }
}

export async function listObjects(store: ObjectStore, bucket: string, prefix = "", limit = Infinity, timeout = 30_000) {
  const objects: StoredObject[] = [];
  let token: string | undefined;
  do {
    const query: Record<string, string> = { "list-type": "2", prefix, "max-keys": String(Math.min(1000, limit)), ...(token && { "continuation-token": token }) };
    const xml = await (await must(() => send(store, "GET", bucket, "", { query, timeout }), timeout < 10_000 ? 1 : 3)).text();
    for (const [, item] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g))
      objects.push({ key: field(item, "Key")!, size: Number(field(item, "Size")), modified: field(item, "LastModified") ?? "" });
    token = field(xml, "IsTruncated") === "true" ? field(xml, "NextContinuationToken") : undefined;
  } while (token && objects.length < limit);
  return objects;
}
