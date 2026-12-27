// Checks the real media stores with the same code the site uses, then deletes its own test files.
// Settings come from the environment (see media-keys.ps1). Nothing secret is printed.
// Run: node --experimental-strip-types scripts/media-check.mjs
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deleteObject, getObject, headObject, listObjects, putObject, signedLink } from "../src/lib/object-store.ts";
import { bytesSource, mediaPlaces, openMedia, removeMedia, saveMedia } from "../src/lib/media-stores.ts";

const site = "https://crypticdesign.net";
const names = { PRIMARY: "Cloudflare", BACKUP: "Backblaze" };
const folder = "check-" + randomUUID();
let failures = 0;
const say = (mark, text) => console.log(mark.padEnd(6) + text);
async function check(text, work) {
  try {
    if ((await work()) === false) throw Error("unexpected answer");
    say("OK", text);
    return true;
  } catch (error) {
    failures++;
    // Only our own short messages. A signed link could hold a key ID.
    say("FAIL", text + ". " + (/^Storage|^The |^unexpected/.test(error.message) ? error.message : "No answer from the service") + ".");
    return false;
  }
}
const read = (side, name) => process.env[`MEDIA_${side}_${name}`] ?? "";
const plain = (url, init = {}) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(30_000) });
const same = async (response, bytes) => response !== null && Buffer.from(await response.arrayBuffer()).equals(bytes);
const shown = [];

for (const side of ["PRIMARY", "BACKUP"]) {
  const store = { endpoint: read(side, "ENDPOINT"), region: read(side, "REGION"), keyId: read(side, "KEY_ID"), secret: read(side, "SECRET") };
  const buckets = { public: read(side, "PUBLIC_BUCKET"), private: read(side, "PRIVATE_BUCKET") };
  if (![...Object.values(store), ...Object.values(buckets)].every(Boolean)) {
    say("SKIP", names[side] + ": no key saved yet");
    continue;
  }
  shown.push(side);
  console.log("\n" + names[side]);
  const address = process.env[`NEXT_PUBLIC_MEDIA_${side}_URL`]?.replace(/\/$/, "");
  const small = randomBytes(200_000);
  // Two pieces, as a long video is sent.
  const large = randomBytes(66 * 1024 * 1024);
  if (!(await check("The key opens both buckets", async () => {
    for (const bucket of Object.values(buckets)) await listObjects(store, bucket, folder, 1, 9_000);
  }))) continue;
  try {
    for (const [shelf, bucket] of Object.entries(buckets)) {
      const key = folder + "/small file.bin";
      await check(`Save, read and jump inside a file (${shelf})`, async () => {
        // Text on purpose: R2 zips it on the way out, which hides its size from careless code.
        await putObject(store, bucket, key, bytesSource(small), { type: "text/plain; charset=utf-8" });
        return (await same(await getObject(store, bucket, key), small)) && same(await getObject(store, bucket, key, [1000, 1999]), small.subarray(1000, 2000));
      });
    }
    await check("Save a large file in pieces", async () => {
      await putObject(store, buckets.private, folder + "/large.bin", bytesSource(large), { type: "application/octet-stream" });
      return same(await getObject(store, buckets.private, folder + "/large.bin", [large.length - 5000, large.length - 1]), large.subarray(-5000));
    });
    const direct = (bucket) => `${store.endpoint}/${bucket}/${folder}/small%20file.bin`;
    await check("Strangers can't open a private file", async () => {
      const response = await plain(direct(buckets.private));
      await response.body?.cancel();
      return [400, 401, 403].includes(response.status);
    });
    await check("A private link opens it, and a changed link doesn't", async () => {
      const link = signedLink(store, "GET", buckets.private, folder + "/small file.bin", { seconds: 60 });
      const changed = await plain(link.replace(/Signature=./, (m) => m.slice(0, -1) + (m.endsWith("0") ? "1" : "0")));
      await changed.body?.cancel();
      return (await same(await plain(link), small)) && changed.status === 403;
    });
    if (address) await check("Anyone can open a public file", async () => same(await plain(`${address}/${folder}/small%20file.bin`), small));
    else say("LATER", "Public address: waiting for the media domain");
    for (const [shelf, url, method] of [
      ["public", address && `${address}/${folder}/small%20file.bin`, "GET"],
      ["private", signedLink(store, "GET", buckets.private, folder + "/small file.bin", { seconds: 60 }), "GET"],
    ]) {
      if (!url) continue;
      const response = await plain(url, { method: "OPTIONS", headers: { Origin: site, "Access-Control-Request-Method": method, "Access-Control-Request-Headers": "range" } }).catch(() => null);
      const allowed = response?.headers.get("access-control-allow-origin");
      say(allowed === site || allowed === "*" ? "OK" : "LATER", `Browser access from crypticdesign.net (${shelf})${allowed ? "" : ": not set yet"}`);
    }
  } finally {
    await check("Test files deleted", async () => {
      for (const bucket of Object.values(buckets)) {
        for (const { key } of await listObjects(store, bucket, folder)) await deleteObject(store, bucket, key);
        if ((await listObjects(store, bucket, folder)).length) return false;
      }
      return (await headObject(store, buckets.private, folder + "/large.bin")) === null;
    });
  }
}

if (shown.length === 2 && !failures) {
  console.log("\nBoth together");
  // The code needs an address for each store. Reading with keys doesn't use it.
  for (const side of shown) process.env[`NEXT_PUBLIC_MEDIA_${side}_URL`] ||= read(side, "ENDPOINT") + "/none";
  const video = fileURLToPath(new URL("../tests/fixtures/video", import.meta.url));
  const files = readdirSync(video).map((name) => ({ key: `${folder}/${name}`, bytes: readFileSync(path.join(video, name)) }));
  const endpoint = process.env.MEDIA_PRIMARY_ENDPOINT;
  try {
    await check("A sample video is saved to both", async () => {
      for (const { key, bytes } of files) await saveMedia("private", key, bytesSource(bytes), "application/octet-stream", { both: true });
      return mediaPlaces()?.length === 2;
    });
    process.env.MEDIA_PRIMARY_ENDPOINT = "https://main-store-is-off.invalid";
    await check("With Cloudflare switched off, the video still comes from Backblaze", async () => {
      for (const { key, bytes } of files) if (!(await same(await openMedia("private", key), bytes))) return false;
    });
  } finally {
    process.env.MEDIA_PRIMARY_ENDPOINT = endpoint;
    await check("Sample video deleted from both", () => removeMedia("private", files.map(({ key }) => key)));
  }
}
if (!shown.length) failures++;
console.log("\n" + (failures ? "RESULT: something needs fixing" : shown.length === 2 ? "RESULT: both stores work" : `RESULT: ${names[shown[0]]} works`));
process.exitCode = failures ? 1 : 0;
