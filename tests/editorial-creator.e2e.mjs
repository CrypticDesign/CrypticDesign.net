// Creator journey against the real RPCs in the isolated cluster. See qa-editorial.ps1.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { startProvider } from "./editorial-provider.mjs";

const provider = await startProvider();
const site = "http://localhost:3376";
const path = "/creator-tools/master-control";
const operator = "http://127.0.0.1:3376";
const workspace = "/internal/account-administration/master-control";
const api = site + "/api/creator/editorial";
const suffix = randomUUID().slice(0, 8);
const story = "Listening to the Halcyon " + suffix;
const slug = "listening-to-the-halcyon-" + suffix;
const secretText = "Creator-only timing notes " + suffix;
const dir = "qa-screens/editorial";
await mkdir(dir, { recursive: true });
const server = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", "3376"],
  {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PGPASSWORD: undefined,
      ...provider.env,
      EDITORIAL_LOCAL_ENABLED: "true",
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
  for (let i = 0; !started && i < 240; i++) {
    if (server.exitCode !== null) throw Error("Server exited");
    await delay(500);
  }
  assert.ok(started);
  browser = await chromium.launch({
    args: ["--host-resolver-rules=MAP localhost 127.0.0.1", "--disable-dev-shm-usage"],
  });

  // Without the exact creator grant the API refuses. Members get an explanation, visitors a 404.
  for (const role of [null, "ordinary", "insider"]) {
    const other = await member(role);
    assert.equal((await other.context.request.get(api, { timeout: 180000 })).status(), 403, "api " + role);
    const response = await other.page.goto(site + path, { waitUntil: "domcontentloaded" });
    assert.equal(response.status(), role ? 200 : 404, "page " + role);
    if (role) {
      page = other.page;
      await page.getByRole("heading", { level: 2, name: "Your account doesn’t include Creator Studio" }).waitFor();
      assert.equal(await btn("Start a draft").count(), 0, "no workspace for " + role);
      assert.equal(await page.locator("main").getByRole("link", { name: "Back to My Home" }).getAttribute("href"), "/");
      assert.doesNotMatch(await page.locator("main").innerText(), /upgrade|subscribe|\$/i);
      if (role === "ordinary")
        for (const [name, width] of [["desktop", 1440], ["mobile", 390]]) {
          await page.setViewportSize({ width, height: 960 });
          await accessibility("creator-no-access-" + name);
        }
    }
    await other.context.close();
  }

  const writer = await member("contributor");
  page = writer.page;
  const opened = await page.goto(site + path, { waitUntil: "domcontentloaded" });
  assert.equal(opened.status(), 200);
  await page.getByText("No stories yet.").waitFor();
  await page.getByRole("heading", { level: 1, name: "Creator Studio", exact: true }).waitFor();
  const drawer = page.getByRole("navigation", { name: "Creator Studio drawer" });
  const tool = (name) => drawer.getByRole("link", { name, exact: true });
  assert.deepEqual((await drawer.getByRole("link").allInnerTexts()).map((v) => v.toLowerCase()), ["overview", "stories", "reviews", "projects", "assets", "collections"]);
  const sections = page.getByRole("navigation", { name: "My Home sections" });
  assert.match(await sections.locator('summary[aria-current="page"]').innerText(), /creator studio/i);
  assert.equal(await sections.getByRole("link", { name: /Overview/ }).first().getAttribute("href"), "/");
  const primary = page.getByRole("navigation", { name: "Primary" });
  assert.equal(await primary.locator('[aria-current="page"]').innerText().then((t) => t.toLowerCase()), "home");
  assert.equal(await page.getByRole("navigation", { name: /breadcrumb/ }).count(), 0, "one section navigation");
  assert.equal(await page.locator("body").getByText("Master Control").count(), 0, "creators see one name");
  await accessibility("creator-empty");
  for (const name of ["Projects", "Collections", "Assets"]) {
    await tool(name).click();
    await page.getByRole("heading", { level: 1, name }).waitFor();
    await page.getByText("Not available yet", { exact: true }).waitFor();
    await accessibility("creator-" + name.toLowerCase());
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { level: 1, name: "Assets" }).waitFor();
  await tool("Overview").click();
  await idle();

  // An untitled draft is recoverable, and only ciphertext is kept in the tab.
  await btn("Start a draft").click();
  await text("Public summary").fill("Unsaved " + secretText);
  await page.waitForFunction(() => sessionStorage.getItem("cry.creator.new.0"));
  assert.ok(!(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).includes(secretText));
  await btn("Save draft").click();
  await page.getByText("Add a title before saving.").waitFor();
  page.once("dialog", (d) => d.accept());
  await page.reload({ waitUntil: "domcontentloaded" });
  await btn("Start a draft").click();
  await btn("Recover changes").click();
  assert.equal(await text("Public summary").inputValue(), "Unsaved " + secretText);

  await text("Title").fill(story);
  assert.equal(await text("Web address (slug)").inputValue(), "", "recovered drafts keep their own address");
  await text("Web address (slug)").fill(slug);
  await text("Public summary").fill("How the shield pulse sounds from the cockpit.");
  await btn("Save draft").click();
  await status("Draft saved.");
  assert.equal(await page.evaluate(() => sessionStorage.length), 0, "saved drafts leave no tab copy");
  assert.ok(await btn("Submit for review").isDisabled(), "incomplete drafts cannot be submitted");

  await text("Byline").fill("Test creator");
  await input("Audio and Music").check();
  await input("Singularis Communications").check();
  await input("Community").check();
  await text("Public body").fill("The pulse has a rhythm.");
  await btn("Creator").click();
  await text("Creator body").fill(secretText);
  await btn("Link").click();
  assert.equal(
    await text("Creator body").inputValue(),
    secretText + "\n[Link text](https://example.com)",
    "adding a link keeps existing writing",
  );
  await text("Creator body").fill(secretText);
  await text("Where does this material come from?").fill("My own writing.");
  const preview = page.getByRole("complementary", { name: "Story preview" });
  assert.equal(await preview.getByText(secretText).count(), 0, "public preview hides creator text");
  await page.getByRole("combobox", { name: "Preview audience", exact: true }).selectOption("creator");
  await preview.getByText(secretText).waitFor();
  await page.getByText("Checklist complete").waitFor();
  assert.ok(await btn("Submit for review").isDisabled(), "unsaved changes cannot be submitted");
  await btn("Save draft").click();
  await status("Draft saved.");
  await page.locator("button:enabled").filter({ hasText: "Save draft" }).waitFor();
  for (const [name, width] of [["desktop", 1440], ["tablet", 768], ["mobile", 390]]) {
    await page.setViewportSize({ width, height: 960 });
    await accessibility("creator-editor-" + name);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await text("Public summary").evaluate((e) => e.scrollIntoView({ block: "start" }));
  const header = await page.locator(".my-home-navigation").boundingBox();
  const aside = await preview.boundingBox();
  assert.ok(aside.y >= header.y + header.height, "the sticky navigation does not cover the preview");
  await page.screenshot({ path: dir + "/creator-editor-scrolled.png", animations: "disabled" });

  // The entry point is in My Home.
  const home = await writer.context.newPage();
  await home.goto(site + "/", { waitUntil: "domcontentloaded" });
  assert.equal(
    await home.getByRole("link", { name: "Open Creator Studio", exact: true }).getAttribute("href", { timeout: 60000 }),
    path,
  );
  await home.close();

  // Leaving with unsaved changes needs a choice.
  await text("Subtitle").fill("Discard me");
  await btn("Back to your stories").click();
  await btn("Discard changes").click();
  await btn(story).waitFor();
  await idle();
  await accessibility("creator-library");
  await btn(story).click();
  assert.equal(await text("Subtitle").inputValue(), "");

  // Another tab saves first. The older copy is refused and the writing stays on screen.
  const list = await (await writer.context.request.get(api)).json();
  const id = list.items[0].id;
  const headers = { origin: site, "x-creator-workspace": list.binding };
  const { item } = await (await writer.context.request.get(api + "?id=" + id)).json();
  const save = (document, version, extra = headers) =>
    writer.context.request.post(api, { headers: extra, data: { action: "save", id, version, document } });
  assert.equal((await save({ ...item.document, subtitle: "Second tab" }, item.version)).status(), 200);
  await text("Subtitle").fill("First tab");
  await btn("Save draft").click();
  await page.getByText("This draft changed in another tab or window.").waitFor();
  assert.equal(await text("Subtitle").inputValue(), "First tab");
  await btn("Back to your stories").click();
  await btn("Discard changes").click();
  await btn(story).click();
  assert.equal(await text("Subtitle").inputValue(), "Second tab");

  // Direct requests cannot skip the boundary or claim studio clearance.
  const current = item.version + 1;
  assert.equal((await save(item.document, current, { ...headers, origin: "http://example.com" })).status(), 403);
  assert.equal((await save(item.document, current, { origin: site })).status(), 403);
  assert.equal((await save({ ...item.document, rights: "owned" }, current)).status(), 422);
  assert.equal((await save({ ...item.document, featured: true }, current)).status(), 422);

  // Other creators cannot see or change it. Draft-only access cannot submit.
  const other = await member("creator");
  const theirs = await (await other.context.request.get(api)).json();
  assert.equal(theirs.total, 0);
  assert.equal(theirs.canSubmit, false);
  assert.equal((await other.context.request.get(api + "?id=" + id)).status(), 404);
  const theirHeaders = { origin: site, "x-creator-workspace": theirs.binding };
  for (const [data, expected] of [
    [{ action: "save", id, version: current, document: item.document }, 404],
    [{ action: "submit", id, version: current }, 403],
  ])
    assert.equal((await other.context.request.post(api, { headers: theirHeaders, data })).status(), expected);
  await other.page.goto(site + path, { waitUntil: "domcontentloaded" });
  await other.page.getByRole("button", { name: "Start a draft", exact: true }).click();
  await other.page.getByText("Your current access allows private drafts only.").waitFor();
  assert.equal(await other.page.getByRole("button", { name: "Submit for review", exact: true }).count(), 0);

  await btn("Submit for review").click();
  await page.getByText("You won’t be able to edit or withdraw it here afterward.").waitFor();
  await btn("Keep editing").click();
  await btn("Submit for review").click();
  await btn("Submit story").click();
  await status("Submitted for studio review.");
  await page.getByRole("heading", { level: 1, name: "Reviews" }).waitFor();
  await idle();
  await page.locator("main li").getByText("With the studio", { exact: true }).waitFor();
  assert.equal(await btn(story).count(), 0, "submitted stories are receipts");
  assert.equal((await writer.context.request.get(api + "?id=" + id)).status(), 404);
  await idle();
  await accessibility("creator-submitted");
  // Submission alone never publishes.
  assert.equal((await writer.context.request.get(site + "/releases/" + slug, { timeout: 180000 })).status(), 404);

  // The studio edits its copy, then sends the story back with a note. The creator never sees those edits.
  const studio = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  await studio.addInitScript({ path: "node_modules/axe-core/axe.min.js" });
  await provider.login(studio, operator, "operator");
  const desk = await studio.newPage();
  desk.setDefaultTimeout(25000);
  desk.setDefaultNavigationTimeout(180000);
  desk.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  await desk.goto(operator + workspace, { waitUntil: "domcontentloaded" });
  const csrf = (await studio.cookies(operator)).find((c) => c.name === "cry_operator_csrf_local").value;
  const signed = { "x-cry-operator-request": "1", "x-cry-operator-csrf": csrf, origin: operator };
  assert.equal((await studio.request.post(operator + "/api/operator/session", { headers: signed, timeout: 120000 })).status(), 201);
  await desk.reload({ waitUntil: "domcontentloaded" });
  const press = (name) => desk.getByRole("button", { name, exact: true });
  const settled = () => desk.locator('main[aria-busy="false"]').waitFor();
  async function decide(name, message, result) {
    await settled();
    await press(name).click();
    await desk.getByRole("textbox", { name: "Note to the creator" }).fill(message);
    if (name === "Send back") await desk.screenshot({ path: dir + "/creator-send-back.png", animations: "disabled" });
    await press("Confirm " + name.toLowerCase()).click();
    await desk.getByText(result).waitFor();
    await settled();
  }
  await desk.getByRole("heading", { level: 2, name: "New from creators" }).waitFor();
  await desk.getByText("From a creator", { exact: true }).first().waitFor();
  const own = page;
  page = desk;
  await accessibility("control-overview-submission");
  page = own;
  await press(story).first().click();
  await settled();
  assert.equal(await press("Archive").count(), 0, "a submission is sent back or declined, not archived silently");
  await desk.getByLabel("Title", { exact: true }).fill("Studio working title");
  await press("Save draft").click();
  await desk.getByText("Draft saved.").waitFor();
  const reply = "Tell us what the pilot hears.\n\nOne more paragraph is enough.";
  await decide("Send back", reply, "Sent back. The creator can read your note");
  await desk.getByRole("heading", { level: 1, name: "Publishing queue" }).waitFor();
  assert.equal(await press("Studio working title").count(), 0, "the story is private to its creator again");
  assert.equal((await studio.request.get(operator + "/api/operator/editorial?action=get&id=" + id, { headers: signed })).status(), 404);

  await tool("Overview").click();
  await idle();
  await page.getByRole("heading", { level: 2, name: "Revise your story" }).waitFor();
  await page.getByText("Tell us what the pilot hears.").first().waitFor();
  assert.equal(await page.getByText("Studio working title").count(), 0);
  for (const [name, width] of [["desktop", 1440], ["mobile", 390]]) {
    await page.setViewportSize({ width, height: 960 });
    await accessibility("creator-overview-" + name);
  }
  await page.locator(".arcade-filter-menu > summary").click();
  assert.equal(await page.getByRole("navigation", { name: "Compact Creator Studio navigation" }).getByRole("link").count(), 6);
  await page.getByRole("navigation", { name: "Compact Creator Studio navigation" }).getByRole("link", { name: "Reviews" }).click();
  await idle();
  await page.getByText("Changes requested", { exact: true }).waitFor();
  await accessibility("creator-reviews-mobile");
  await page.setViewportSize({ width: 1440, height: 960 });
  await accessibility("creator-reviews-desktop");
  await btn("Revise this story").click();
  await page.getByText("Tell us what the pilot hears.").waitFor();
  assert.equal(await text("Title").inputValue(), story, "studio edits stay with the studio");
  await text("Public body").fill("The pulse has a rhythm. The pilot hears it first.");
  // Moving to another page with unsaved writing asks first.
  page.once("dialog", (d) => d.dismiss());
  await tool("Reviews").click();
  assert.equal(await page.getByRole("heading", { level: 1 }).innerText().then((v) => v.toLowerCase()), "edit draft");
  await btn("Save draft").click();
  await status("Draft saved.");
  await page.getByText("Tell us what the pilot hears.").waitFor();
  await btn("Submit for review").click();
  await btn("Submit story").click();
  await status("Submitted for studio review.");
  await idle();
  assert.equal(await page.getByText("Tell us what the pilot hears.").count(), 0, "a new submission starts clean");

  await desk.getByRole("navigation", { name: "Master Control drawer" }).getByRole("link", { name: "Publishing queue" }).click();
  await settled();
  await press(story).click();
  await decide("Decline", "This doesn’t fit the current season.", "Declined. The creator can read your note.");
  await tool("Reviews").click();
  await idle();
  await page.locator("main li").getByText("Not accepted", { exact: true }).waitFor();
  await page.getByText("This doesn’t fit the current season.").waitFor();
  await tool("Stories").click();
  await idle();
  const filter = page.getByRole("combobox", { name: "Status" });
  await filter.selectOption("draft");
  await btn("Find stories").click();
  await page.getByText("No stories match.").waitFor();
  await btn("Clear filters").click();
  await page.locator("main li").getByText(story).waitFor();
  await idle();
  await accessibility("creator-stories");
  assert.equal((await writer.context.request.get(api + "?status=archived")).status(), 400);
  await studio.close();

  // Losing access mid-draft stops saving but keeps the writing visible.
  await btn("Start a draft").click();
  await text("Title").fill("Interrupted " + suffix);
  assert.equal(await text("Web address (slug)").inputValue(), "interrupted-" + suffix);
  await provider.revoke(writer.id);
  await btn("Save draft").click();
  await page.getByText("Your access changed or another account signed in.").waitFor();
  assert.equal(await text("Title").inputValue(), "Interrupted " + suffix);
  assert.ok(await btn("Save draft").isDisabled());
  const revoked = await (await writer.context.request.get(site + path)).text();
  assert.ok(revoked.includes("Your account doesn’t include Creator Studio"));
  assert.ok(!revoked.includes("Interrupted " + suffix));
  assert.deepEqual(errors, []);
  console.log("PASS creator drafts, recovery, isolation, conflicts, submission and revocation");
} catch (e) {
  if (page && !page.isClosed()) {
    console.log((await page.locator("main").innerText({ timeout: 3000 }).catch(() => "")).slice(0, 900));
    await page.screenshot({ path: dir + "/creator-failure.png", timeout: 5000 }).catch(() => {});
  }
  throw e;
} finally {
  await browser?.close();
  await provider.close();
  if (server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([once(server, "exit"), delay(2000)]);
  }
}
