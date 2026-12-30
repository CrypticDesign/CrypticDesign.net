// A small S3-compatible store for tests and the local viewer. Loopback only.
// It checks every signature, signed length and checksum, as the real services do.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const enc = (v) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const xml = (v) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sha = (v) => createHash("sha256").update(v).digest("hex");

export async function startStore({ folder, port = 0, keyId, secret, region = "auto", publicBuckets = ["public"] }) {
  await mkdir(folder, { recursive: true });
  const requests = [];
  // Names of the next requests to turn away as busy, such as "HEAD".
  const busy = [];
  const uploads = new Map();
  // One flat, safe file name per object, with its headers beside it.
  const place = (bucket, key) => path.join(folder, enc(bucket), createHash("sha1").update(key).digest("hex"));
  function authorized(req, url) {
    const q = url.searchParams;
    const given = q.get("X-Amz-Signature") ?? "";
    const [id, ...scope] = (q.get("X-Amz-Credential") ?? "").split("/");
    const time = q.get("X-Amz-Date") ?? "";
    const at = Date.parse(time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
    const age = (Date.now() - at) / 1000;
    if (id !== keyId || scope.join("/") !== `${time.slice(0, 8)}/${region}/s3/aws4_request` || !(age > -900) || age > Number(q.get("X-Amz-Expires"))) return false;
    const names = q.get("X-Amz-SignedHeaders").split(";");
    const search = [...q].filter(([k]) => k !== "X-Amz-Signature").map(([k, v]) => enc(k) + "=" + enc(v)).sort().join("&");
    const canonical = [req.method, url.pathname, search, names.map((n) => n + ":" + (req.headers[n] ?? "") + "\n").join(""), names.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
    const key = [time.slice(0, 8), region, "s3", "aws4_request"].reduce((k, v) => createHmac("sha256", k).update(v).digest(), "AWS4" + secret);
    const wanted = createHmac("sha256", key).update(["AWS4-HMAC-SHA256", time, scope.join("/"), sha(canonical)].join("\n")).digest("hex");
    return given.length === wanted.length && timingSafeEqual(Buffer.from(given), Buffer.from(wanted));
  }
  async function receive(req, file) {
    const hash = createHash("md5");
    let size = 0;
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = file + "." + randomUUID();
    await pipeline(req, new Transform({ transform(c, _, next) { hash.update(c); size += c.length; next(null, c); } }), createWriteStream(temporary));
    const sum = hash.digest();
    const claimed = req.headers["content-md5"];
    if (claimed && claimed !== sum.toString("base64")) { await rm(temporary); return null; }
    await rename(temporary, file);
    return { etag: '"' + sum.toString("hex") + '"', size };
  }
  const save = (file, key, info, req) =>
    writeFile(file + ".json", JSON.stringify({ key, size: info.size, etag: info.etag, modified: new Date().toISOString(), type: req.type ?? req.headers["content-type"], cache: req.cache ?? req.headers["cache-control"] }));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://" + req.headers.host);
    const [, bucket, ...rest] = url.pathname.split("/").map(decodeURIComponent);
    const key = rest.join("/");
    const q = url.searchParams;
    requests.push({ method: req.method, bucket, key, range: req.headers.range });
    const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "ETag, Content-Range, Content-Length" };
    const send = (status, body = "", headers = {}) => { res.writeHead(status, { ...cors, ...headers }); res.end(req.method === "HEAD" ? undefined : body); };
    try {
      if (req.method === "OPTIONS") return send(204, "", { "access-control-allow-methods": "GET, HEAD, PUT", "access-control-allow-headers": "range, content-type" });
      const open = ["GET", "HEAD"].includes(req.method) && key && publicBuckets.includes(bucket) && !q.has("X-Amz-Signature");
      if (!open && !authorized(req, url)) return send(403, "<Error><Code>SignatureDoesNotMatch</Code></Error>");
      if (busy[0] === req.method) { busy.shift(); req.resume(); return send(503, "<Error><Code>SlowDown</Code></Error>"); }
      const file = place(bucket, key);
      if (req.method === "GET" && !key) {
        const all = [];
        for (const name of await readdir(path.join(folder, enc(bucket))).catch(() => []))
          if (name.endsWith(".json")) all.push(JSON.parse(await readFile(path.join(folder, enc(bucket), name), "utf8")));
        const found = all.filter((o) => o.key.startsWith(q.get("prefix") ?? "") && o.key > (q.get("continuation-token") ?? "")).sort((a, b) => (a.key < b.key ? -1 : 1));
        const page = found.slice(0, Number(q.get("max-keys") ?? 1000));
        const more = found.length > page.length;
        return send(200, `<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${xml(page.at(-1).key)}</NextContinuationToken>` : ""}${page.map((o) => `<Contents><Key>${xml(o.key)}</Key><LastModified>${o.modified}</LastModified><Size>${o.size}</Size></Contents>`).join("")}</ListBucketResult>`);
      }
      if (req.method === "POST" && q.has("uploads")) {
        const id = randomUUID();
        uploads.set(id, { type: req.headers["content-type"], cache: req.headers["cache-control"], parts: new Map() });
        return send(200, `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
      }
      const upload = q.has("uploadId") && uploads.get(q.get("uploadId"));
      if (q.has("uploadId") && !upload) return send(404, "<Error><Code>NoSuchUpload</Code></Error>");
      if (req.method === "PUT" && upload) {
        const part = Number(q.get("partNumber"));
        const info = await receive(req, file + ".part-" + q.get("uploadId") + "-" + part);
        if (!info) return send(400, "<Error><Code>BadDigest</Code></Error>");
        upload.parts.set(part, info);
        return send(200, "", { etag: info.etag });
      }
      if (req.method === "POST" && upload) {
        let body = "";
        for await (const chunk of req.setEncoding("utf8")) body += chunk;
        const wanted = [...body.matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag>/g)].map((m) => [Number(m[1]), m[2]]);
        if (!wanted.length || wanted.some(([n, tag]) => upload.parts.get(n)?.etag !== tag)) return send(400, "<Error><Code>InvalidPart</Code></Error>");
        const joined = file + "." + randomUUID();
        let size = 0;
        for (const [n] of wanted) {
          const piece = file + ".part-" + q.get("uploadId") + "-" + n;
          await pipeline(createReadStream(piece), createWriteStream(joined, { flags: "a" }));
          size += upload.parts.get(n).size;
          await rm(piece);
        }
        await rename(joined, file);
        await save(file, key, { size, etag: '"' + randomUUID() + "-" + wanted.length + '"' }, upload);
        uploads.delete(q.get("uploadId"));
        return send(200, "<CompleteMultipartUploadResult></CompleteMultipartUploadResult>");
      }
      if (req.method === "DELETE") {
        if (upload) { for (const n of upload.parts.keys()) await rm(file + ".part-" + q.get("uploadId") + "-" + n, { force: true }); uploads.delete(q.get("uploadId")); }
        else { await rm(file, { force: true }); await rm(file + ".json", { force: true }); }
        return send(204);
      }
      if (req.method === "PUT") {
        const info = await receive(req, file);
        if (!info) return send(400, "<Error><Code>BadDigest</Code></Error>");
        await save(file, key, info, req);
        return send(200, "", { etag: info.etag });
      }
      const meta = JSON.parse(await readFile(file + ".json", "utf8").catch(() => "null"));
      if (!meta || !(await stat(file).catch(() => null))) return send(404, "<Error><Code>NoSuchKey</Code></Error>");
      const headers = { ...cors, "accept-ranges": "bytes", etag: meta.etag, "content-type": q.get("response-content-type") ?? meta.type ?? "application/octet-stream" };
      if (meta.cache) headers["cache-control"] = q.get("response-cache-control") ?? meta.cache;
      if (q.has("response-content-disposition")) headers["content-disposition"] = q.get("response-content-disposition");
      const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
      let start = 0, end = meta.size - 1;
      if (range && (range[1] || range[2])) {
        start = range[1] ? Number(range[1]) : Math.max(0, meta.size - Number(range[2]));
        if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
        if (start > end) return send(416, "", { "content-range": "bytes */" + meta.size });
        headers["content-range"] = `bytes ${start}-${end}/${meta.size}`;
      }
      headers["content-length"] = end - start + 1;
      // R2 does the same: zipped text has no size.
      if (/gzip/.test(req.headers["accept-encoding"] ?? "") && /mpegurl|json|text\/plain/.test(headers["content-type"])) delete headers["content-length"];
      res.writeHead(headers["content-range"] ? 206 : 200, headers);
      if (req.method === "HEAD" || end < start) return res.end();
      await pipeline(createReadStream(file, { start, end }), res).catch(() => {});
    } catch { if (!res.headersSent) send(500, "<Error><Code>InternalError</Code></Error>"); else res.destroy(); }
  });
  const listen = (on) => new Promise((done, fail) => server.once("error", fail).listen(on, "127.0.0.1", () => { server.off("error", fail); done(); }));
  await listen(port);
  port = server.address().port;
  const stop = () => new Promise((done) => { server.close(done); server.closeAllConnections(); });
  const endpoint = "http://127.0.0.1:" + port;
  return { endpoint, region, keyId, secret, requests, busy, stop, start: () => listen(port) };
}

/** Settings for two independent test stores, in the names the app reads. */
export const storeEnv = (primary, backup) => Object.fromEntries([["PRIMARY", primary], ["BACKUP", backup]].flatMap(([side, s]) => [
  [`MEDIA_${side}_ENDPOINT`, s.endpoint], [`MEDIA_${side}_REGION`, s.region], [`MEDIA_${side}_KEY_ID`, s.keyId], [`MEDIA_${side}_SECRET`, s.secret],
  [`MEDIA_${side}_PUBLIC_BUCKET`, "public"], [`MEDIA_${side}_PRIVATE_BUCKET`, "private"], [`NEXT_PUBLIC_MEDIA_${side}_URL`, s.endpoint + "/public"],
]));
