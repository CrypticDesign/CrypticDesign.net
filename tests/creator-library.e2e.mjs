// Projects, assets, studio decisions, reader access and export against the real RPCs. See qa-editorial.ps1.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import nodePath from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import sharp from "sharp";
import { startProvider } from "./editorial-provider.mjs";
import { startStore, storeEnv } from "./object-store.mjs";

const provider = await startProvider();
const site = "http://localhost:3378";
const path = "/creator-tools/master-control";
const operator = "http://127.0.0.1:3378";
const workspace = "/internal/account-administration/master-control";
const api = site + "/api/creator/library";
const control = operator + "/api/operator/editorial";
const files = await mkdtemp(nodePath.join(os.tmpdir(), "creator-library-"));
const main = await startStore({ folder: nodePath.join(files, "a"), keyId: "one", secret: "first" });
const second = await startStore({ folder: nodePath.join(files, "b"), keyId: "two", secret: "second" });
const stores = storeEnv(main, second);
const suffix = randomUUID().slice(0, 8);
const story = "Drawing the Halcyon " + suffix;
const slug = "drawing-the-halcyon-" + suffix;
const hidden = "Member-only drawing notes " + suffix;
const dir = "qa-screens/editorial";
await mkdir(dir, { recursive: true });
const server = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", "3378"],
  {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PGPASSWORD: undefined,
      ...provider.env,
      EDITORIAL_LOCAL_ENABLED: "true",
      CREATOR_FILES_DIR: nodePath.join(files, "files"),
      ...stores,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
);
server.stderr.pipe(process.stderr);
let started = false;
server.stdout.on("data", (chunk) => {
  if (chunk.toString().includes("Ready in")) started = true;
});
let browser, page;
const btn = (name) => page.getByRole("button", { name, exact: true });
const input = (name) => page.getByLabel(name, { exact: true });
const text = (name) => page.getByRole("textbox", { name, exact: true });
const status = (text) => page.getByRole("status").filter({ hasText: text }).waitFor();
const idle = () => page.locator('main[aria-busy="false"]').waitFor();
async function accessibility(name) {
  // Let a control finish fading from disabled to enabled before its contrast is measured.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50)))));
  const result = await page.evaluate(async () => {
    const report = await window.axe.run(document.querySelector("main"), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    return report.violations.map((v) => [v.id, v.impact, v.nodes.map((n) => n.target).slice(0, 3)]);
  });
  assert.deepEqual(result, [], name + " accessibility violations");
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    "horizontal overflow " + name,
  );
  await page.screenshot({ path: dir + "/" + name + ".png", animations: "disabled", fullPage: true });
}
async function member(role) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  await context.addInitScript({ path: "node_modules/axe-core/axe.min.js" });
  const id = role && (await provider.login(context, site, role));
  const view = await context.newPage();
  view.setDefaultTimeout(25000);
  view.setDefaultNavigationTimeout(180000);
  view.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  return { context, id, page: view };
}
const errors = [];
try {
  for (let i = 0; i < 240 && !started; i++) await delay(250);
  assert.ok(started, "Local site did not start");
  browser = await chromium.launch();
  // A photo with a location in it, a real sound, and a file larger than one upload part.
  const photo = await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#6f7bff" } })
    .composite([{ input: Buffer.from('<svg width="1200" height="800"><path d="M200 600L600 160l400 440z" fill="#0b1024"/></svg>') }])
    .withExif({ IFD0: { Artist: "Hidden camera owner" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "30/1 16/1 0/1" } })
    .jpeg()
    .toBuffer();
  assert.ok(photo.includes("Hidden camera owner"));
  const sound = Buffer.alloc(44 + 8000);
  sound.write("RIFF", 0); sound.writeUInt32LE(36 + 8000, 4); sound.write("WAVEfmt ", 8); sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22); sound.writeUInt32LE(8000, 24); sound.writeUInt32LE(8000, 28);
  sound.writeUInt16LE(1, 32); sound.writeUInt16LE(8, 34); sound.write("data", 36); sound.writeUInt32LE(8000, 40);
  const model = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(9 * 1024 * 1024, 7)]);

  const writer = await member("contributor");
  page = writer.page;
  await page.goto(site + path + "#projects", { waitUntil: "domcontentloaded" });
  const drawer = page.getByRole("navigation", { name: "Creator Studio drawer" });
  const tool = async (name) => {
    await drawer.getByRole("link", { name, exact: true }).click();
    await idle();
  };
  await page.getByText("No projects yet.").waitFor({ timeout: 90000 });
  await accessibility("library-projects-empty");
  await btn("Start a project").click();
  await text("Name").fill("Halcyon drawings");
  await text("Summary").fill("Concept art for the ship.");
  await btn("Save project").click();
  await status("Project saved.");

  // Files are checked by content, not by name.
  await tool("Assets");
  await page.getByText("No assets yet.").waitFor();
  const add = async (name, mimeType, buffer, title, extra = async () => {}) => {
    await input("File").setInputFiles({ name, mimeType, buffer });
    await text("Title").fill(title);
    await extra();
    await btn("Add asset").click();
  };
  await add("ship.png", "image/png", Buffer.from("<html>not an image</html>"), "Fake");
  await page.getByText("doesn’t match its name").waitFor({ timeout: 90000 });
  await add("ship.jpg", "image/jpeg", photo, "Halcyon side view", () =>
    page.getByRole("combobox", { name: "Project", exact: true }).first().selectOption({ label: "Halcyon drawings" }),
  );
  const fact = (label) => page.locator("aside dl > div").filter({ hasText: label }).locator("dd").innerText().then((v) => v.toLowerCase());
  await page.getByRole("heading", { level: 3, name: "Before you submit" }).waitFor();
  assert.deepEqual([await fact("Review"), await fact("Rights"), await fact("Canon"), await fact("Readers")], ["private", "not checked", "working", "not cleared"]);
  assert.ok(await btn("Submit for review").isDisabled());
  await text("Description").fill("The Halcyon from the side");
  await text("Credit line").fill("Test pilot");
  await page.getByRole("combobox", { name: "Origin" }).selectOption("ai-assisted");
  await text("Rights owner").fill("Test pilot");
  await text("License or permission").fill("All rights reserved");
  await text("Proof of rights").fill("Layered working file");
  await page.getByText("Name the tools or models you used.").waitFor();
  await text("Source material").fill("My own pencil sketch");
  await btn("Save asset").click();
  await page.getByText("Asset saved.").waitFor();
  await page.locator("aside img").evaluate((image) => image.decode());
  for (const [name, width] of [["desktop", 1440], ["mobile", 390]]) {
    await page.setViewportSize({ width, height: 960 });
    await accessibility("library-asset-" + name);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await btn("Back to your assets").click();
  await add("theme.wav", "audio/wav", sound, "Halcyon hum", () => page.getByRole("combobox", { name: "Made from" }).selectOption({ label: "Halcyon side view" }));
  await page.getByText("Made from Halcyon side view, version 1").waitFor();
  await btn("Back to your assets").click();
  await add("ship.glb", "model/gltf-binary", model, "Halcyon model");
  await page.getByText("Browsers can’t show this kind of file here.").waitFor({ timeout: 60000 });
  await btn("Back to your assets").click();
  await page.getByRole("searchbox", { name: "Asset title" }).fill("side");
  await page.getByRole("button", { name: "Halcyon model", exact: true }).waitFor({ state: "detached" });
  await page.getByRole("searchbox", { name: "Asset title" }).fill("");
  await page.locator("main li img").first().evaluate((image) => image.decode());
  await accessibility("library-assets");

  const library = await (await writer.context.request.get(api)).json();
  const asset = library.assets.find((a) => a.current.details.title === "Halcyon side view");
  const ship = library.assets.find((a) => a.current.details.title === "Halcyon model");
  const file = (id, number = 1, extra = "") => `${api}?id=${id}&number=${number}${extra}`;
  const web = await (await writer.context.request.get(file(asset.id))).body();
  assert.equal((await sharp(web).metadata()).format, "webp");
  assert.ok(!web.includes("Hidden camera owner") && !(await sharp(web).metadata()).exif, "shared pictures carry no camera or location data");
  assert.ok((await (await writer.context.request.get(file(ship.id, 1, "&download"))).body()).equals(model), "the original downloads unchanged");
  const partial = await writer.context.request.get(file(library.assets.find((a) => a.kind === "audio").id), { headers: { range: "bytes=0-9" } });
  assert.equal(partial.status(), 206);

  // Private by default, for other creators, plain members, visitors and the studio.
  const other = await member("contributor");
  assert.equal((await other.context.request.get(file(asset.id))).status(), 404);
  assert.equal((await other.context.request.get(api + "?id=" + asset.id)).status(), 404);
  const plain = await member("member");
  const visitor = await member();
  for (const person of [plain, visitor]) assert.equal((await person.context.request.get(file(asset.id))).status(), 403);
  const forged = { action: "save_project", version: 0, name: "Forged", summary: "", archived: false };
  assert.equal((await writer.context.request.post(api, { data: forged, headers: { origin: site } })).status(), 403, "writes need the page binding");
  assert.equal((await writer.context.request.post(api, { data: forged, headers: { origin: "http://example.com", "x-creator-workspace": library.binding } })).status(), 403);
  assert.equal((await writer.context.request.post(api, { data: { ...forged, owner: "x" }, headers: { origin: site, "x-creator-workspace": library.binding } })).status(), 400);

  await tool("Collections");
  await btn("Start a collection").click();
  await text("Name").fill("Launch set");
  await page.getByRole("checkbox", { name: "Halcyon side view" }).check();
  await page.getByRole("checkbox", { name: "Halcyon model" }).check();
  await btn("Save collection").click();
  await status("Collection saved.");
  await page.getByText("Assets: 2").waitFor();
  await accessibility("library-collections");

  // The picture goes into a story, and the two are submitted together or not at all.
  await tool("Stories");
  await btn("Start a draft").click();
  await text("Title").fill(story);
  await text("Byline").fill("Test pilot");
  await text("Public summary").fill("How the ship was drawn.");
  await page.getByRole("checkbox", { name: "Art Direction" }).check();
  await text("Public body").fill("The first line sets the wing.");
  await btn("Member").click();
  await text("Member body").fill(hidden);
  await btn("Public").count().then((n) => (n ? btn("Public").click() : page.getByRole("button", { name: /^Public/ }).click()));
  await page.getByRole("combobox", { name: "Add an asset" }).selectOption({ label: "Halcyon side view · Image" });
  await page.getByText("Name the tools or models you used.").waitFor();
  await page.getByRole("checkbox", { name: "Community" }).check();
  await text("Where does this material come from?").fill("My own work");
  await btn("Save draft").click();
  await status("Draft saved.");
  await page.locator('aside[aria-label="Story preview"] img').evaluate((image) => image.decode());
  await accessibility("library-story");
  assert.ok(await btn("Submit for review").isDisabled());
  await page.getByText("Finish the details of “Halcyon side view” in Assets to submit.").waitFor();
  // The server refuses it too, and keeps both the story and the asset private.
  const drafts = await (await writer.context.request.get(site + "/api/creator/editorial?status=draft")).json();
  const refused = await writer.context.request.post(site + "/api/creator/editorial", {
    data: { action: "submit", id: drafts.items[0].id, version: drafts.items[0].version },
    headers: { origin: site, "x-creator-workspace": drafts.binding },
  });
  assert.equal(refused.status(), 422);
  assert.match((await refused.json()).error, /Name the tools or models/);
  await tool("Assets");
  await btn("Halcyon side view").click();
  await text("Tools or models").fill("Example Paint 4");
  await btn("Save asset").click();
  await page.getByText("Asset saved.").waitFor();
  await page.getByText("In the story “" + story + "”").waitFor();
  await tool("Projects");
  await btn("Halcyon drawings").click();
  await page.getByRole("combobox", { name: "Add a story to this project" }).selectOption({ label: story });
  await btn(story).waitFor();
  await accessibility("library-project");
  await btn(story).click();
  await btn("Submit for review").click();
  await btn("Submit story").click();
  await status("Submitted for studio review.");
  await idle();
  await btn("Halcyon side view").waitFor();
  await accessibility("library-reviews");

  // Studio: four separate decisions.
  const studio = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  await studio.addInitScript({ path: "node_modules/axe-core/axe.min.js" });
  await provider.login(studio, operator, "operator");
  const own = page;
  page = await studio.newPage();
  page.setDefaultTimeout(25000);
  page.setDefaultNavigationTimeout(180000);
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  await page.goto(operator + workspace, { waitUntil: "domcontentloaded" });
  const csrf = (await studio.cookies(operator)).find((c) => c.name === "cry_operator_csrf_local").value;
  const signed = { "x-cry-operator-request": "1", "x-cry-operator-csrf": csrf, origin: operator };
  assert.equal((await studio.request.post(operator + "/api/operator/session", { headers: signed, timeout: 120000 })).status(), 201);
  await page.reload({ waitUntil: "domcontentloaded" });
  const desk = page.getByRole("navigation", { name: "Master Control drawer" });
  const place = async (name) => {
    await desk.getByRole("link", { name, exact: true }).click();
    await idle();
  };
  await page.getByRole("button", { name: /^Creator assets \(1\)/ }).click();
  await btn("Halcyon side view").waitFor({ timeout: 90000 });
  const studioFile = (id) => control + "?action=asset_file&id=" + id + "&number=1";
  assert.equal((await studio.request.get(studioFile(ship.id), { headers: signed })).status(), 404, "unsubmitted work stays private from the studio");
  assert.equal((await studio.request.get(studioFile(asset.id))).status(), 401);
  for (const width of [1440, 800]) {
    await page.setViewportSize({ width, height: 960 });
    for (const link of await desk.getByRole("link").all()) {
      const box = await link.boundingBox();
      const row = await desk.boundingBox();
      assert.ok(box && box.x + box.width <= width + 1 && box.y + box.height <= row.y + row.height + 1, "every page fits in the third row at " + width);
    }
    await accessibility("control-assets-" + width);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await btn("Halcyon side view").click();
  await page.getByRole("img", { name: "The Halcyon from the side" }).waitFor({ timeout: 60000 });
  assert.equal(await btn("Clear for readers").count(), 0, "readers wait for rights and review");
  const decide = async (choice, reason, result) => {
    await btn(choice).click();
    await page.getByRole("textbox", { name: /^(Reason, for|Note to the creator)/ }).fill(reason);
    await btn("Confirm " + choice.toLowerCase()).click();
    await page.getByRole("status").filter({ hasText: result }).waitFor();
  };
  await btn("Approve asset").click();
  await accessibility("control-asset");
  await btn("Cancel").click();
  await decide("Approve asset", "Fits the story", "Review set to “Approved”");
  assert.equal(await page.getByText("Not checked", { exact: true }).count(), 1, "approval does not verify rights");
  await decide("Verify rights", "Saw the working file", "Rights set to “Verified”");
  await decide("Clear for readers", "Ready for launch", "Readers set to “Cleared for readers”");
  await page.setViewportSize({ width: 390, height: 960 });
  await accessibility("control-asset-mobile");
  await page.setViewportSize({ width: 1440, height: 960 });

  // Publish the story through the real API, then read it as everyone.
  const command = async (data) => {
    const response = await studio.request.post(control, { headers: signed, data: { requestId: randomUUID(), ...data }, timeout: 90000 });
    const result = await response.json();
    assert.equal(response.status(), 200, data.action + ": " + JSON.stringify(result).slice(0, 300));
    return result;
  };
  const listed = await (await studio.request.get(control + "?action=list&origin=creator", { headers: signed })).json();
  const id = listed.items.find((i) => i.title === story).id;
  let item = (await (await studio.request.get(control + "?action=get&id=" + id, { headers: signed })).json()).item;
  item = (await command({ action: "save", id, version: item.version, reason: "Clearance", document: { ...item.document, rights: "owned", disclosure: "cleared" } })).item;
  for (const action of ["submit", "approve", "commit"]) item = (await command({ action, id, version: item.version, reason: "Test release" })).item;
  item = (await command({ action: "publish", id, version: item.version, revision: item.revision, reason: "Test release", confirmed: true })).item;
  await visitor.page.goto(site + "/releases/" + slug, { waitUntil: "domcontentloaded" });
  const picture = visitor.page.getByRole("img", { name: "The Halcyon from the side" });
  await picture.scrollIntoViewIfNeeded();
  await picture.evaluate((image) => image.decode());
  const address = await picture.evaluate((image) => image.src);
  assert.ok(!(await visitor.page.content()).includes(hidden));
  await visitor.page.screenshot({ path: dir + "/library-published.png", animations: "disabled" });

  // The live list gets only the public part, with a clean copy of the picture.
  await place("Releases");
  await btn(`Publish ${story} on the site`).click({ timeout: 60000 });
  await btn("Publish now").click();
  await page.getByRole("status").filter({ hasText: "Published to the practice copy on this computer." }).waitFor({ timeout: 60000 });
  await accessibility("control-release");
  const shipped = await (await fetch(`${main.endpoint}/public/stories/list.json`)).text();
  assert.ok(shipped.includes("The first line sets the wing.") && !shipped.includes(hidden) && !shipped.includes("My own work") && !shipped.includes("Layered working file"));
  const [exported] = JSON.parse(shipped);
  const kept = exported.sections[0].media[0].file;
  assert.match(kept, new RegExp(`^stories/${slug}/[0-9a-f]{32}\\.webp$`));
  const image = Buffer.from(await (await fetch(`${second.endpoint}/public/${kept}`)).arrayBuffer());
  assert.ok(!image.includes("Hidden camera owner"));

  await btn("Take down " + story).click();
  await page.getByRole("status").filter({ hasText: "Taken down" }).waitFor({ timeout: 60000 });
  assert.equal(await (await fetch(`${main.endpoint}/public/stories/list.json`)).text(), "[]");
  for (const store of [main, second]) assert.equal((await fetch(`${store.endpoint}/public/${kept}`)).status, 404);

  // Withdrawing one asset removes it from the live story at once.
  await place("Assets");
  await page.getByRole("combobox", { name: "Asset review" }).selectOption("approved");
  await btn("Find assets").click();
  await btn("Halcyon side view").click();
  await decide("Withdraw from readers", "Private studio reason", "Readers set to “Withdrawn from readers”");
  assert.equal((await visitor.context.request.get(address)).status(), 404);
  await visitor.page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await picture.count(), 0);
  await place("History");
  await page.locator("main ol").getByText("Asset reader access decided").first().waitFor();

  // The creator sees the outcome but no studio reasons, and a new version starts over.
  page = own;
  await tool("Assets");
  await btn("Halcyon side view").click();
  await page.getByText("Studio: Readers set to withdrawn from readers").waitFor();
  assert.ok(!(await page.locator("main").innerText()).includes("Private studio reason"));
  assert.ok(!JSON.stringify(await (await writer.context.request.get(api + "?id=" + asset.id)).json()).includes("Private studio reason"));
  assert.equal(await text("Title").isEditable(), false);
  await btn("Add a version with the same file").click();
  await page.getByText("Version added with the same file.").waitFor();
  assert.deepEqual([await fact("Review"), await fact("Rights")], ["private", "not checked"]);
  await page.getByText("Version 1", { exact: true }).waitFor();
  await btn("Submit for review").click();
  await btn("Submit asset").click();
  await page.getByText("Submitted for studio review.").waitFor();
  page = await studio.pages()[0];
  await place("Assets");
  await btn("Halcyon side view").click();
  await decide("Send back", "Show the other wing.\nThen send it again.", "The creator can read your note.");
  page = own;
  await tool("Reviews");
  await page.getByText("Show the other wing.").waitFor();
  await btn("Halcyon side view").click();
  await btn("Back to your assets").waitFor();
  await page.getByText("Changes requested", { exact: true }).waitFor();

  // Losing access locks the library and keeps every record.
  await provider.revoke(writer.id);
  assert.equal((await writer.context.request.get(api)).status(), 403);
  assert.deepEqual(errors, []);
  console.log("PASS creator projects, assets, versions, studio decisions, reader access and export");
} catch (e) {
  if (page && !page.isClosed()) {
    console.log((await page.locator("main").innerText({ timeout: 3000 }).catch(() => "")).slice(0, 900));
    await page.screenshot({ path: dir + "/library-failure.png", timeout: 5000 }).catch(() => {});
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
  await rm(files, { recursive: true, force: true }).catch(() => {});
}
