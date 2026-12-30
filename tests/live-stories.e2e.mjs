// Proves that a finished production build picks up a new story and drops a deleted one without another release.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startStore, storeEnv } from "./object-store.mjs";
import { emptyDocument } from "../src/lib/editorial.ts";
import { exportStory, removeStory } from "../src/lib/story-export.ts";

const root = await mkdtemp(path.join(os.tmpdir(), "live-stories-"));
const main = await startStore({ folder: path.join(root, "a"), keyId: "one", secret: "first" });
const second = await startStore({ folder: path.join(root, "b"), keyId: "two", secret: "second" });
const settings = storeEnv(main, second);
Object.assign(process.env, settings);
// The site itself gets the two public addresses and no keys, as on the live site.
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
for (const name of Object.keys(settings)) if (!name.startsWith("NEXT_PUBLIC_")) delete env[name];
const site = "http://127.0.0.1:3381";
const next = "node_modules/next/dist/bin/next";
let server;
const get = async (page) => {
  const response = await fetch(site + page);
  return { status: response.status, body: await response.text() };
};
async function until(what, check) {
  const started = Date.now();
  while (Date.now() - started < 150_000) {
    if (await check()) return console.log(`${what}: ${Math.round((Date.now() - started) / 1000)} s`);
    await delay(3000);
  }
  assert.fail(what + " took too long");
}
try {
  const built = spawnSync(process.execPath, [next, "build"], { env, windowsHide: true, encoding: "utf8" });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  server = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", "3381"], { env, windowsHide: true, stdio: "ignore" });
  await until("Site ready", () => get("/community").then((r) => r.status === 200, () => false));
  const page = "/releases/live-test";
  assert.equal((await get(page)).status, 404);
  const document = {
    ...emptyDocument(), title: "Live test story", slug: "live-test", summary: "Summary", author: "Studio", classifications: ["Production"], destinations: ["community"],
    rights: "owned", disclosure: "cleared", provenance: "Own", variants: { public: "Everyone can read this.", member: "Members read this secret line." },
    media: [{ id: "sin-identity", audience: "public", alt: "Art", credit: "Studio", transcript: "" }],
  };
  assert.equal(await exportStory({ document, revision: 1, publishedAt: new Date().toISOString() }, async () => null), null);
  const shown = async (yes) => {
    const [story, community, map, ...lists] = await Promise.all([page, "/community", "/sitemap.xml", "/", "/entertainment", "/entertainment/stories", "/search?q=live"].map(get));
    return lists.every((list) => list.body.includes("Live test story") === yes) && story.status === (yes ? 200 : 404) && community.body.includes("Live test story") === yes && map.body.includes(page) === yes;
  };
  await until("New story appears", () => shown(true));
  assert.ok(!(await get(page)).body.includes("secret line"));
  await main.stop();
  await delay(65_000);
  for (let i = 0; i < 3; i++) assert.ok(await shown(true), "an outage at one store changes nothing");
  await main.start();
  assert.equal(await removeStory("live-test"), null);
  await until("Deleted story disappears", () => shown(false));
  await Promise.all([main.stop(), second.stop()]);
  await delay(65_000);
  for (const address of ["/", "/community", "/products/singularis", "/sitemap.xml"]) assert.equal((await get(address)).status, 200, address);
  console.log("PASS live stories: added, kept through an outage and deleted without a site release");
} finally {
  server?.kill("SIGTERM");
  await Promise.allSettled([main.stop(), second.stop()]);
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
