// Two media stores, our own video player and studio video preparation. See qa-editorial.ps1.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import nodePath from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { startProvider } from "./editorial-provider.mjs";
import { startStore, storeEnv } from "./object-store.mjs";

const provider = await startProvider();
const root = await mkdtemp(nodePath.join(os.tmpdir(), "media-"));
const main = await startStore({ folder: nodePath.join(root, "a"), keyId: "one", secret: randomUUID() });
const second = await startStore({ folder: nodePath.join(root, "b"), keyId: "two", secret: randomUUID(), region: "us-west-004" });
Object.assign(process.env, storeEnv(main, second));
const { saveMedia, bytesSource } = await import("../src/lib/media-stores.ts");
const site = "http://localhost:3379";
const operator = "http://127.0.0.1:3379";
const control = operator + "/api/operator/editorial";
const api = site + "/api/creator/library";
const inbox = nodePath.join(root, "videos");
const suffix = randomUUID().slice(0, 8);
const slug = "watching-the-halcyon-" + suffix;
const dir = "qa-screens/editorial";
await mkdir(dir, { recursive: true });
await mkdir(inbox);
// The real converter is used where it is installed. Otherwise a small prepared video stands in.
const converter = ["ffmpeg", "ffprobe"].every((name) => spawnSync(name, ["-version"], { windowsHide: true }).status === 0);
await writeFile(nodePath.join(inbox, "No captions.mp4"), "x");
if (converter) {
  const made = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=12:d=120", "-f", "lavfi", "-i", "sine=f=200:d=120", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", nodePath.join(inbox, "Overture.mp4")], { windowsHide: true });
  assert.equal(made.status, 0);
  await writeFile(nodePath.join(inbox, "Overture.srt"), "1\n00:00:01,000 --> 00:00:06,000\nHalcyon, this is control.\n\n2\n00:01:05,000 --> 00:01:15,000\nHolding at the ring.\n");
}
async function fixture(viewers, title) {
  const id = randomUUID();
  const shelf = viewers === "public" ? "public" : "private";
  const types = { m3u8: "application/vnd.apple.mpegurl", mp4: "video/mp4", webp: "image/webp", vtt: "text/vtt", txt: "text/plain; charset=utf-8" };
  for (const name of ["v0.mp4", "v0.m3u8", "poster.webp", "captions.vtt", "transcript.txt", "master.m3u8"])
    await saveMedia(shelf, `videos/${id}/${name}`, bytesSource(await readFile("tests/fixtures/video/" + name)), types[name.split(".")[1]], { both: true });
  const record = { id, viewers, title, description: "Test video", credit: "Test studio", seconds: 48, heights: [360], bytes: 90000, source: "Fixture.mp4", preparedAt: new Date().toISOString(), removedAt: null };
  await saveMedia("private", `video-records/${id}.json`, bytesSource(Buffer.from(JSON.stringify(record))), "application/json", { both: true });
  return id;
}
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", "3379"], {
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env, PGPASSWORD: undefined, ...provider.env, EDITORIAL_LOCAL_ENABLED: "true", CREATOR_FILES_DIR: "", MEDIA_INBOX_DIR: inbox,
    NEXT_TELEMETRY_DISABLED: "1",
  },
});
server.stderr.pipe(process.stderr);
let started = false;
server.stdout.on("data", (chunk) => (started ||= chunk.toString().includes("Ready in")));
let browser, page;
const errors = [];
const btn = (name) => page.getByRole("button", { name, exact: true });
async function accessibility(name) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50)))));
  const result = await page.evaluate(async () => {
    const report = await window.axe.run(document.querySelector("main"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
    return report.violations.map((v) => [v.id, v.impact, v.nodes.map((n) => n.target).slice(0, 3)]);
  });
  assert.deepEqual(result, [], name + " accessibility violations");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "horizontal overflow " + name);
  await page.screenshot({ path: dir + "/" + name + ".png", animations: "disabled", fullPage: true });
}
async function person(role, base = site) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  await context.addInitScript({ path: "node_modules/axe-core/axe.min.js" });
  if (role) await provider.login(context, base, role);
  const view = await context.newPage();
  view.setDefaultTimeout(30000);
  view.setDefaultNavigationTimeout(180000);
  view.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  return { context, page: view };
}
const now = () => page.locator("video").first().evaluate((v) => v.currentTime);
async function plays(past, wait = 45000) {
  const from = Date.now();
  while ((await now()) <= past) {
    assert.ok(Date.now() - from < wait, `the video stays at ${await now()}, expected past ${past}`);
    await delay(200);
  }
}
/** Presses play once the page is ready to answer. */
async function watch(scope = page.locator("figure").first()) {
  const play = scope.getByRole("button", { name: /^(Watch from the start|Watch video)$/ });
  await play.waitFor({ timeout: 60000 });
  for (let i = 0; i < 40 && (await play.count()); i++) {
    await play.click({ timeout: 2000 }).catch(() => {});
    await delay(250);
  }
}
try {
  for (let i = 0; i < 240 && !started; i++) await delay(250);
  assert.ok(started, "Local site did not start");
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });

  // A creator's file goes from the browser to private storage, not through the site.
  const writer = await person("contributor");
  page = writer.page;
  await page.goto(site + "/creator-tools/master-control#assets", { waitUntil: "domcontentloaded" });
  await page.getByText("No assets yet.").waitFor({ timeout: 90000 });
  const model = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(9 * 1024 * 1024, 7)]);
  const sound = Buffer.alloc(44 + 8000 * 3);
  sound.write("RIFF", 0); sound.writeUInt32LE(36 + 24000, 4); sound.write("WAVEfmt ", 8); sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22); sound.writeUInt32LE(8000, 24); sound.writeUInt32LE(8000, 28);
  sound.writeUInt16LE(1, 32); sound.writeUInt16LE(8, 34); sound.write("data", 36); sound.writeUInt32LE(24000, 40);
  for (const [name, mimeType, buffer, title] of [["ship.glb", "model/gltf-binary", model, "Model"], ["hum.wav", "audio/wav", sound, "Hum"]]) {
    await page.getByLabel("File", { exact: true }).setInputFiles({ name, mimeType, buffer });
    await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
    await btn("Add asset").click();
    await page.getByRole("heading", { level: 3, name: "Before you submit" }).waitFor({ timeout: 90000 });
    if (title === "Hum") await page.locator("aside audio").evaluate((a) => new Promise((ok, no) => { a.onloadedmetadata = ok; a.onerror = no; a.preload = "auto"; a.load(); }));
    await btn("Back to your assets").click();
  }
  const uploads = [...main.requests, ...second.requests].filter((r) => r.method === "PUT" && r.key.startsWith("uploads/"));
  assert.equal(uploads.length, 4, "three parts for the model and one for the sound");
  const library = await (await writer.context.request.get(api)).json();
  const [ship, hum] = ["Model", "Hum"].map((t) => library.assets.find((a) => a.current.details.title === t));
  const download = await writer.context.request.get(`${api}?id=${ship.id}&number=1&download`, { maxRedirects: 0 });
  assert.equal(download.status(), 302);
  assert.ok((await (await writer.context.request.get(`${api}?id=${ship.id}&number=1&download`)).body()).equals(model));
  const send = async (data) => {
    const response = await writer.context.request.post(api, { data, headers: { origin: site, "x-creator-workspace": library.binding } });
    assert.equal(response.status(), 200, JSON.stringify(await response.json()).slice(0, 200));
    return response.json();
  };
  const details = { ...hum.current.details, description: "A low hum", credit: "Test pilot", transcript: "A steady engine hum.", origin: "human", rightsOwner: "Test pilot", rightsLicense: "Own work", rightsProof: "Session file" };
  await send({ action: "save_asset", id: hum.id, version: hum.version, project: null, details });
  const again = (await (await writer.context.request.get(api)).json()).assets.find((a) => a.id === hum.id);
  await send({ action: "submit_asset", id: hum.id, version: again.version });

  // The studio prepares a video from the folder.
  const studio = await person("operator", operator);
  page = studio.page;
  const workspace = operator + "/internal/account-administration/master-control";
  await page.goto(workspace, { waitUntil: "domcontentloaded" });
  const csrf = (await studio.context.cookies(operator)).find((c) => c.name === "cry_operator_csrf_local").value;
  const signed = { "x-cry-operator-request": "1", "x-cry-operator-csrf": csrf, origin: operator };
  assert.equal((await studio.context.request.post(operator + "/api/operator/session", { headers: signed, timeout: 120000 })).status(), 201);
  const command = async (data, status = 200) => {
    const response = await studio.context.request.post(control, { headers: signed, data: { requestId: randomUUID(), ...data }, timeout: 120000 });
    const result = await response.json();
    assert.equal(response.status(), status, data.action + ": " + JSON.stringify(result).slice(0, 300));
    return result;
  };
  assert.equal((await studio.context.request.get(control + "?action=videos")).status(), 401);
  await command({ action: "video_prepare", file: "../secret.mp4", title: "x", description: "x", credit: "x", viewers: "everyone" }, 400);
  await page.goto(workspace + "#assets", { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  const videos = page.getByRole("region", { name: "Studio videos" });
  await videos.getByText("No captions.mp4").waitFor({ timeout: 90000 });
  assert.ok(await btn("Prepare No captions.mp4").isDisabled(), "captions come first");
  let open;
  if (converter) {
    await btn("Prepare Overture.mp4").click();
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("Overture " + suffix);
    await page.getByRole("textbox", { name: /^Description/ }).fill("Test patterns move across the screen");
    await page.getByRole("combobox", { name: "Who can watch" }).selectOption("public");
    await accessibility("control-video-form");
    await btn("Start preparing").click();
    await videos.getByText("In progress", { exact: true }).waitFor();
    await videos.getByText(/Making the quality levels: [1-9]/).waitFor({ timeout: 90000 }).catch(() => {});
    await page.screenshot({ path: dir + "/control-video-progress.png" });
    await videos.getByRole("heading", { name: "Ready for stories (1)" }).waitFor({ timeout: 180000 });
    await videos.getByText("2:00 · 720p, 480p").waitFor();
    open = (await (await studio.context.request.get(control + "?action=videos", { headers: signed })).json()).videos[0].id;
  } else open = await fixture("public", "Overture " + suffix);
  const closed = await fixture("members", "Members cut " + suffix);
  await page.reload({ waitUntil: "domcontentloaded" });
  await videos.getByRole("heading", { name: "Ready for stories (2)" }).waitFor({ timeout: 60000 });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 960 });
    await accessibility("control-videos-" + width);
  }
  await page.setViewportSize({ width: 1440, height: 960 });

  // Clear the sound, then publish a story with an open video, a members' video and the sound.
  const settle = (field, was, value) => command({ action: "decide", id: hum.id, number: 1, field, was, value, reason: "Checked" });
  await settle("rights", "pending", "verified");
  await settle("review", "submitted", "approved");
  await settle("publication", "none", "cleared");
  const id = randomUUID();
  const media = (key, audience, alt, transcript = "") => ({ id: key, audience, alt, credit: "Test studio", transcript });
  const document = {
    property: "singularis", type: "Media update", title: "Watching the Halcyon " + suffix, subtitle: "", slug, summary: "A video story.", author: "Test studio",
    classifications: ["Production"], destinations: ["community"], variants: { public: "Before the video.\n\n[Media 1]\n\nWatch the opening.", member: "Watch the longer cut." },
    media: [media("stream:public:" + open, "public", "Overture"), media("audio:" + hum.id + ":1", "public", "Engine hum", "A steady engine hum."), media("stream:members:" + closed, "member", "Members cut")],
    canon: "WORKING", disclosure: "cleared", rights: "owned", provenance: "Test footage", seoTitle: "", seoDescription: "", socialTitle: "", socialDescription: "", featured: false, relatedReleases: [], relatedContent: [],
  };
  await command({ action: "save", id, version: 0, reason: "Mixed", document: { ...document, media: [media("stream:members:" + closed, "public", "Members cut")] } }, 422);
  let item = (await command({ action: "save", id, version: 0, reason: "Test story", document })).item;
  await page.goto(workspace + "#stories", { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await btn(document.title).waitFor({ timeout: 60000 });
  await page.locator('main[aria-busy="false"]').waitFor();
  await btn(document.title).click();
  await page.getByText("[Media 3] Members cut " + suffix, { exact: true }).waitFor();
  // The editor shows every picture, and a clip can be watched before anyone approves it.
  await page.waitForFunction(() => [...document.querySelectorAll('[class*="thumbnail"] img')].filter((i) => i.naturalWidth > 0).length === 2, null, { timeout: 30000 });
  await btn("Open full-page preview").click();
  const shown = page.locator('[aria-label="Publication preview"] figure').first();
  assert.ok(await shown.evaluate((f) => f.previousElementSibling.textContent === "Before the video." && f.nextElementSibling.textContent === "Watch the opening."), "the video sits inside the text");
  await shown.scrollIntoViewIfNeeded();
  await watch(shown);
  await shown.locator("video").evaluate((v) => new Promise((done) => { v.ontimeupdate = () => v.currentTime > 1 && done(); }));
  await accessibility("control-video-preview");
  await btn("Back to editing").click();
  assert.equal((await studio.context.request.get(control + "?action=video_file&file=v0.mp4&id=stream:public:" + open, { headers: signed })).status(), 416, "never a whole video at once");
  assert.equal((await studio.context.request.get(control + "?action=video_file&file=poster.webp&id=stream:public:" + open)).status(), 401);
  await accessibility("control-video-story");
  await page.reload({ waitUntil: "domcontentloaded" }); // Stops the preview, so only the visitor's requests count below.
  for (const action of ["submit", "approve", "commit"]) item = (await command({ action, id, version: item.version, reason: "Test release" })).item;
  await command({ action: "publish", id, version: item.version, revision: item.revision, reason: "Test release", confirmed: true });

  // A visitor sees the picture only, until they choose to watch.
  const visitor = await person();
  page = visitor.page;
  main.requests.length = second.requests.length = 0;
  await page.goto(site + "/releases/" + slug, { waitUntil: "domcontentloaded" });
  await page.getByText("Watch the opening.").waitFor({ timeout: 90000 });
  await btn("Watch video").scrollIntoViewIfNeeded();
  await page.locator("figure img").first().evaluate((image) => image.decode());
  await delay(1000);
  const fetched = () => [...main.requests, ...second.requests].filter((r) => /\.(mp4|m3u8|wav)$/.test(r.key));
  assert.deepEqual(fetched(), [], "nothing plays or loads before someone asks");
  assert.ok(!(await page.content()).includes(closed), "visitors never learn about the members' video");
  for (const [name, width] of [["desktop", 1440], ["mobile", 390]]) {
    await page.setViewportSize({ width, height: 960 });
    await accessibility("video-" + name);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(site + "/community", { waitUntil: "domcontentloaded" });
  const card = page.locator("article").filter({ hasText: document.title });
  await card.locator("img").scrollIntoViewIfNeeded();
  await card.locator("img").evaluate((image) => image.decode());
  await page.screenshot({ path: dir + "/community-card.png" });
  await page.goto(site + "/releases/" + slug, { waitUntil: "domcontentloaded" });
  await watch();
  await plays(2);
  assert.ok(await page.locator("video").first().evaluate((v) => v.textTracks[0]?.cues?.length >= 2 && v.videoWidth > 0));
  if (converter) assert.equal(await page.locator("video").first().evaluate((v) => v.videoHeight), 720, "a good connection starts at full quality");
  if (converter) assert.deepEqual(await page.getByRole("combobox", { name: "Quality" }).locator("option").allInnerTexts(), ["Automatic", "720p", "480p"]);
  await accessibility("video-playing");
  await page.getByText("Transcript", { exact: true }).first().click();
  await page.getByRole("region", { name: "Transcript of Overture" }).getByText("Halcyon, this is control.").waitFor();

  // The main store goes down in the middle of the video. The second copy carries on from the same moment.
  await main.stop();
  second.requests.length = 0;
  const later = converter ? 72 : 40;
  await page.locator("video").first().evaluate((v, t) => (v.currentTime = t), later);
  await plays(later + 2);
  assert.ok(second.requests.some((r) => r.key === `videos/${open}/v0.mp4` || r.key === `videos/${open}/v1.mp4`) || !converter, "the second store sends the rest");
  await page.reload({ waitUntil: "domcontentloaded" });
  if (converter) await page.getByRole("button", { name: /^Continue from 1:1/ }).waitFor();
  await watch();
  await plays(1, 60000);
  // With both stores down the player says so, and works again when one returns.
  await second.stop();
  page = (await person()).page; // Someone new, with nothing saved in the browser.
  await page.goto(site + "/releases/" + slug, { waitUntil: "domcontentloaded" });
  await watch();
  await page.getByText("The video could not be played.").waitFor({ timeout: 90000 });
  await accessibility("video-failed");
  await second.start();
  await btn("Try the video again").click();
  await plays(1, 60000);
  // The first store's cancelled start must not pause the copy that took over.
  for (let i = 0; i < 6; i++) {
    const { page: next, context } = await person();
    page = next;
    await page.goto(site + "/releases/" + slug, { waitUntil: "domcontentloaded" });
    await watch();
    await plays(0.5, 30000);
    await context.close();
  }

  // Members-only video follows the reader's access, even with the main store down.
  const address = (file) => `${site}/api/editorial/video?` + new URLSearchParams({ slug, revision: String(item.revision), id: "stream:members:" + closed, file });
  assert.equal((await visitor.context.request.get(address("master.m3u8"))).status(), 404);
  assert.equal((await fetch(`${second.endpoint}/public/videos/${closed}/v0.mp4`)).status, 404, "it was never in the public bucket");
  assert.equal((await fetch(`${second.endpoint}/private/videos/${closed}/v0.mp4`)).status, 403);
  const member = await person("member");
  page = member.page;
  await page.goto(site + "/releases/" + slug, { waitUntil: "domcontentloaded" });
  const cut = page.locator("figure").filter({ hasText: "Members cut" });
  await watch(cut);
  await cut.locator("video").evaluate((v) => new Promise((done) => { v.ontimeupdate = () => v.currentTime > 2 && done(); }));
  assert.equal((await member.context.request.get(address("v0.mp4"))).status(), 404, "only playlists carry links");
  const signedPlaylist = await (await member.context.request.get(address("v0.m3u8"))).text();
  assert.match(signedPlaylist, /X-Amz-Expires=21600/);

  // Connections shows the outage, then repairs the gap it left.
  page = studio.page;
  await page.goto(workspace + "#connections", { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  const storage = page.getByRole("region", { name: "Media storage" });
  await storage.getByText("Not answering", { exact: true }).waitFor({ timeout: 60000 });
  await saveMedia("private", "files/zz/made-during-the-outage", bytesSource(Buffer.from("safe")), "text/plain");
  await main.start();
  await btn("Check both stores").click();
  await storage.getByText("Files with only one good copy: 1").waitFor({ timeout: 30000 });
  await accessibility("control-storage");
  await btn("Copy missing files").click();
  await storage.getByText("Every file has two copies.").waitFor();

  // The live list has the public part only, with files in both stores.
  await delay(5500);
  await command({ action: "export", id });
  const shipped = await (await fetch(`${second.endpoint}/public/stories/list.json`)).text();
  assert.ok(shipped.includes(open) && !shipped.includes(closed) && !shipped.includes("Members cut"));
  const [film, engine] = JSON.parse(shipped)[0].sections[0].media;
  assert.ok(film.id.endsWith(open) && !film.src && /^stories\/[a-z0-9-]+\/[0-9a-f]{32}\.wav$/.test(engine.file));
  for (const store of [main, second]) assert.ok(Buffer.from(await (await fetch(`${store.endpoint}/public/${engine.file}`)).arrayBuffer()).equals(sound));

  // A video readers can watch can't be deleted. After unpublishing, both copies go.
  const refused = await command({ action: "video_remove", id: open }, 422);
  assert.match(refused.error, /Unpublish or change/);
  const current = (await (await studio.context.request.get(control + "?action=get&id=" + id, { headers: signed })).json()).item;
  await command({ action: "unpublish", id, version: current.version, reason: "Test over", confirmed: true });
  await command({ action: "video_remove", id: open });
  for (const store of [main, second]) assert.equal((await fetch(`${store.endpoint}/public/videos/${open}/master.m3u8`)).status, 404);
  assert.deepEqual(errors, []);
  console.log("PASS media stores, video preparation" + (converter ? "" : " (converter not installed, so a prepared sample was used)") + ", playback, outage, members and export");
} catch (e) {
  if (page && !page.isClosed()) {
    console.log((await page.locator("main").innerText({ timeout: 3000 }).catch(() => "")).slice(0, 900));
    await page.screenshot({ path: dir + "/media-failure.png", timeout: 5000 }).catch(() => {});
  }
  throw e;
} finally {
  await browser?.close();
  await provider.close();
  if (server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([once(server, "exit"), delay(2000)]);
  }
  await Promise.allSettled([main.stop(), second.stop()]);
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
