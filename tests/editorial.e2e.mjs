import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, get } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { startProvider } from "./editorial-provider.mjs";

const provider = await startProvider();
const operator = "http://127.0.0.1:3375";
const site = "http://localhost:3375";
const path = "/internal/account-administration/master-control";
const slug = "building-the-halcyon-" + randomUUID().slice(0, 8);
const url = site + "/releases/" + slug;
const dir = "qa-screens/editorial";
// Stands in for the live site. Windows can resolve localhost to an address the test site doesn't use.
const liveSite = createServer((req, res) => {
  get({ host: "127.0.0.1", port: 3375, path: req.url, headers: { host: "localhost:3375" } }, (page) => {
    res.writeHead(page.statusCode);
    page.pipe(res);
  }).on("error", () => res.destroy());
}).listen(3377, "127.0.0.1");
await once(liveSite, "listening");
const liveOrigin = "http://127.0.0.1:3377";
await mkdir(dir, { recursive: true });
const server = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", "3375"],
  {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PGPASSWORD: undefined,
      ...provider.env,
      EDITORIAL_LOCAL_ENABLED: "true",
      // Page checks and post links use this test site, never the live one.
      EDITORIAL_SHARE_ORIGIN: liveOrigin,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
);
server.stderr.pipe(process.stderr);
let started = false;
server.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
  if (chunk.toString().includes("Ready in")) started = true;
});
let browser, page;
const grantText = [
  "The pulse gathers for a quarter beat.",
  "Contact starts on the outward phase.",
  "Review the radial timing diagram.",
];
const labels = ["Member", "Insider", "Creator"];
const btn = (name) => page.getByRole("button", { name, exact: true });
const tool = (name) =>
  page.getByRole("navigation", { name: "Master Control drawer" }).getByRole("link", { name, exact: true });
const input = (name) =>
  ["Action", "Add media", "Preview destination", "Preview audience"].includes(name)
    ? page.getByRole("combobox", { name, exact: true })
    : page.getByLabel(name, { exact: true });
async function idle() {
  await page.locator('main[aria-busy="false"]').waitFor();
}
async function action(name) {
  await idle();
  await btn(name).click();
  await input("Reason").fill("Isolated test of " + name);
  const response = page.waitForResponse(
    (r) => r.url().includes("/api/operator/editorial") && r.request().method() === "POST",
  );
  await btn("Confirm " + name.toLowerCase()).click();
  const r = await response;
  if (!r.ok()) throw Error(name + " failed " + r.status() + " " + (await r.json()).error);
  await idle();
  const json = await r.json();
  console.log(name, json.item.status, json.item.version);
  return json.item;
}
async function issue(context, role) {
  await provider.login(context, operator, role);
  const cookies = await context.cookies(operator);
  const csrf = cookies.find((c) => c.name === "cry_operator_csrf_local").value;
  const headers = { "x-cry-operator-request": "1", "x-cry-operator-csrf": csrf, origin: operator };
  const result = await context.request.post(operator + "/api/operator/session", { headers, timeout: 120000 });
  assert.equal(result.status(), role === "operator" ? 201 : 404, "Step-up " + role + " " + result.status());
  return headers;
}
async function accessibility(name) {
  // Let a control finish fading from disabled to enabled before its contrast is measured.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50)))));
  const result = await page.evaluate(async () => {
    const report = await window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    return report.violations.map((v) => [v.id, v.impact, v.nodes.map((n) => n.target).slice(0, 3)]);
  });
  console.log(name, "accessibility", JSON.stringify(result));
  assert.deepEqual(result, [], name + " accessibility violations");
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    "horizontal overflow " + name,
  );
  await page.screenshot({ path: dir + "/" + name + ".png", animations: "disabled" });
}
try {
  for (let i = 0; !started && i < 240; i++) {
    if (server.exitCode !== null) throw Error("Server exited");
    await delay(1000);
  }
  assert.ok(started);
  browser = await chromium.launch({
    args: ["--host-resolver-rules=MAP localhost 127.0.0.1", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  await context.addInitScript({ path: "node_modules/axe-core/axe.min.js" });
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.setDefaultNavigationTimeout(180000);
  page.on("pageerror", (e) => console.log("Browser error", e.message.slice(0, 160)));
  const gate = await page.goto(operator + path, { waitUntil: "domcontentloaded" });
  assert.equal(gate.status(), 200);
  assert.match(gate.headers()["x-robots-tag"], /noindex/);
  assert.match(gate.headers()["cache-control"], /no-store/);
  const api = operator + "/api/operator/editorial";
  assert.equal((await context.request.get(api)).status(), 401);
  assert.equal((await context.request.get(site + path)).status(), 404);
  await issue(context, "creator");
  const headers = await issue(context, "operator");
  assert.equal(
    (
      await context.request.post(api, { headers: { ...headers, "x-cry-operator-csrf": "invalid" }, data: {} })
    ).status(),
    401,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await idle();
  // Master Control sits in the site shell. Only an operator sees its tile on the reader site.
  assert.equal(await page.getByRole("navigation", { name: "Primary" }).locator('[aria-current="page"]').innerText().then((v) => v.toLowerCase()), "home");
  const sections = page.getByRole("navigation", { name: "My Home sections" });
  assert.match(await sections.locator('summary[aria-current="page"]').innerText(), /master control/i);
  assert.equal((await tool("Overview").getAttribute("aria-current")), "page");
  await accessibility("overview");
  for (const role of ["ordinary", "contributor", "operator"]) {
    const visitor = role === "operator" ? context : await browser.newContext({ reducedMotion: "reduce" });
    await provider.login(visitor, site, role);
    const tab = await visitor.newPage();
    tab.setDefaultNavigationTimeout(180000);
    await tab.goto(site + "/creator-tools/master-control", { waitUntil: "domcontentloaded" });
    const tile = tab.getByRole("navigation", { name: "My Home sections" }).getByRole("link", { name: /Master Control/ });
    assert.equal(await tile.count(), role === "operator" ? 1 : 0, "tile for " + role);
    await tab.goto(site + "/", { waitUntil: "domcontentloaded" });
    assert.equal(await tab.getByRole("navigation", { name: "My Home sections" }).count(), role === "ordinary" ? 0 : 1, "My Home sections for " + role);
    if (role === "operator") {
      await tab.waitForTimeout(2500);
      await tab.screenshot({ path: dir + "/my-home-operator.png", animations: "disabled" });
      await tile.click();
      await tab.waitForURL(operator + path);
      await tab.locator('main[aria-busy="false"]').waitFor();
      await tab.getByRole("heading", { level: 1, name: "Overview" }).waitFor();
      const kept = (await context.cookies(operator)).find((c) => c.name === "cry_operator_csrf_local").value;
      assert.equal(kept, headers["x-cry-operator-csrf"], "arriving from the site keeps open tabs working");
      assert.equal(await tab.getByRole("link", { name: /Creator Studio/ }).first().getAttribute("href"), site + "/creator-tools/master-control");
      await tab.close();
    } else await visitor.close();
  }
  await btn("Write a story").click();
  await input("Title").fill("Building the Halcyon");
  await input("Canonical slug").fill(slug);
  await input("Author").fill("Cryptic Design");
  await input("Public summary").fill("How a shield pulse reads in the v10 gameplay study.");
  await input("Game Design").check();
  for (const name of [
    "Singularis Arcade",
    "Singularis Communications",
    "Community",
    "Singularis Video",
    "Singularis Music",
    "My Home",
  ])
    await input(name).check();
  await btn("Public").click();
  await input("Public body").fill("Everyone can read this part.");
  for (const [i, name] of labels.entries()) {
    await btn(name).click();
    await input(name + " body").fill(grantText[i]);
  }
  if (process.env.EDITORIAL_CAPTURE_DIR) {
    await input("Add media").selectOption("sin-pulse-v10");
    await input("Alt text").fill("Halcyon shield pulse gameplay study");
    await input("Credit").fill("Cryptic Design · v10 internal test");
  }
  await input("Rights and provenance").fill("WORKING, v10 advanceExpulse and Evidence-v10. Local use only.");
  await input("Studio owns the material").check();
  await input("Narrative cleared for local test").check();
  const preview = page.getByRole("complementary", { name: "Publication preview" });
  for (const destination of [
    "singularis.arcade",
    "singularis.communications",
    "community",
    "singularis.video",
    "singularis.music",
    "myhome",
  ]) {
    await input("Preview destination").selectOption(destination);
    for (const [i, level] of ["public", "member", "insider", "creator"].entries()) {
      await input("Preview audience").selectOption(level);
      for (const [j, text] of grantText.entries())
        assert.equal((await preview.innerText()).includes(text), j < i);
    }
  }
  await btn("Mobile").click();
  await page.evaluate(() => window.scrollTo(0, 600));
  const bar = await page.locator(".my-home-navigation").boundingBox();
  assert.ok((await preview.boundingBox()).y >= bar.y + bar.height, "the navigation does not cover the preview");
  if (process.env.EDITORIAL_CAPTURE_DIR) await preview.locator("img").waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessibility("composer");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".arcade-filter-menu > summary").click();
  assert.equal(await page.getByRole("navigation", { name: "Compact Master Control navigation" }).getByRole("link").count(), 8);
  await accessibility("mobile-menu");
  await page.locator(".arcade-filter-menu > summary").click();
  await accessibility("mobile");
  await page.setViewportSize({ width: 768, height: 1024 });
  await accessibility("tablet");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForFunction(() => Object.keys(sessionStorage).some((key) => key.startsWith("cry.editorial.")));
  assert.equal(
    await page.evaluate((text) => JSON.stringify(sessionStorage).includes(text), grantText[0]),
    false,
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.reload({ waitUntil: "domcontentloaded" });
  await idle();
  await btn("Write a story").click();
  await btn("Recover changes").click();
  assert.equal(await input("Title").inputValue(), "Building the Halcyon");
  console.log("Unsaved draft recovered after reload");
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.url().startsWith(api));
  await btn("Save draft").click();
  const result = await (await saved).json();
  assert.ok(result.item, result.error);
  const post = (data) => context.request.post(api, { headers, data });
  const base = { id: result.item.id, version: 1, reason: "Local test case" };
  const early = await post({
    ...base,
    action: "publish",
    revision: 1,
    requestId: randomUUID(),
    confirmed: true,
  });
  assert.equal(early.status(), 409);
  const denied = await post({
    ...base,
    id: randomUUID(),
    version: 0,
    action: "save",
    requestId: randomUUID(),
    document: {
      ...result.item.document,
      slug: "lifa-" + slug,
      property: "lifa",
      destinations: ["community"],
      media: [],
    },
  });
  assert.equal(denied.status(), 403);
  const invalid = await post({
    ...base,
    action: "save",
    requestId: randomUUID(),
    document: { ...result.item.document, variants: { public: "[Invalid](javascript:blocked)" } },
  });
  assert.equal(invalid.status(), 422);
  await action("Submit for review");
  await action("Approve");
  await action("Commit revision");
  const published = await action("Publish");
  await accessibility("published");
  const capture = site + "/api/editorial/media?slug=" + slug + "&revision=1&id=sin-pulse-v10";
  for (const [i, role] of ["public", "member", "insider", "creator"].entries()) {
    const reader = await browser.newContext({ reducedMotion: "reduce" });
    if (i) await provider.login(reader, site, role);
    const tab = await reader.newPage();
    const response = await tab.goto(url, { timeout: 150000, waitUntil: "domcontentloaded" });
    assert.equal(response.status(), 200);
    assert.match(response.headers()["cache-control"], /no-store/);
    const markup = await response.text();
    for (const [j, text] of grantText.entries())
      assert.equal(markup.includes(text), j < i, role + " HTML/RSC variant " + j);
    if (process.env.EDITORIAL_CAPTURE_DIR)
      assert.equal((await reader.request.get(capture)).status(), i ? 200 : 404);
    if (i === 1) await tab.screenshot({ path: dir + "/member.png" });
    if (i === 0 || i === 1) {
      for (const [route, placements] of [
        ["/products/singularis", 2],
        ["/community", 1],
        ["/audio?filter=singularis", 1],
        ["/entertainment/video?filter=singularis", 1],
        ["/", i ? 1 : 0],
      ]) {
        await tab.goto(site + route, { waitUntil: "domcontentloaded", timeout: 150000 });
        assert.equal(
          await tab.locator('[data-editorial] a[href="/releases/' + slug + '"]').count(),
          placements,
          route,
        );
      }
    }
    console.log("Reader verified", role);
    await reader.close();
  }
  // The public part of the story can be posted by hand. Nothing is sent to another site.
  await btn("Prepare a social post").click();
  await page.getByText("Visitors can open this page.").waitFor({ timeout: 90000 });
  const socialData = await (await context.request.get(api + "?action=social", { headers })).text();
  assert.ok(socialData.includes("Everyone can read this part."));
  for (const text of [...grantText, "Evidence-v10"]) assert.ok(!socialData.includes(text), "protected text is never offered");
  const box = page.getByRole("textbox", { name: "Post text for X" });
  assert.equal(await box.inputValue(), "Building the Halcyon\n\nHow a shield pulse reads in the v10 gameplay study.");
  assert.ok(await btn("Open X with this post").isDisabled(), "words are approved before they are posted");
  await box.fill("a".repeat(257));
  await page.getByText("Shorten the text to continue.").waitFor();
  assert.ok(await btn("Approve these words").isDisabled());
  await box.fill("The pulse has a rhythm.");
  await page.getByText("Saved", { exact: true }).waitFor();
  await btn("Add a reply").click();
  await page.getByRole("textbox", { name: "Reply 1 for X" }).fill(grantText[0]);
  await page.getByText("Saved", { exact: true }).waitFor();
  await btn("Approve these words").click();
  await page.getByText("Some of these words come from a protected section.").waitFor();
  await page.getByRole("textbox", { name: "Reply 1 for X" }).fill("Read how it works.");
  await page.getByRole("checkbox", { name: "Put the link in the last reply" }).check();
  await page.getByText("Saved", { exact: true }).waitFor();
  const soon = new Date(Date.now() + 3 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const planned = page.getByLabel("Day and time in Austin");
  await planned.fill(soon + "T10:30");
  await planned.blur();
  await page.getByText(/^Planned for .*10:30/).waitFor();
  await btn("Approve these words").click();
  await page.getByText("Approved. These exact words are locked.").waitFor();
  assert.ok(!(await box.isEditable()));
  const composer = new URL(await page.getByRole("link", { name: "Open X with this post" }).getAttribute("href"));
  assert.equal(composer.searchParams.get("text"), "The pulse has a rhythm.");
  assert.equal(composer.searchParams.get("url"), null, "the link waits for the last reply");
  for (const [name, width] of [["desktop", 1440], ["mobile", 390]]) {
    await page.setViewportSize({ width, height: 960 });
    await accessibility("social-" + name);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  // Reopening the page keeps everything, and a second tab can't overwrite it.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Next up" }).waitFor({ timeout: 60000 });
  const reminders = page.waitForEvent("download");
  await btn("Download calendar reminders").click();
  assert.ok(readFileSync(await (await reminders).path(), "utf8").includes("SUMMARY:Post to X: Building the Halcyon"));
  const stored = (await (await context.request.get(api + "?action=social", { headers })).json()).plans[0];
  const plan = (data) => context.request.post(api, { headers, data: { requestId: randomUUID(), id: stored.id, version: stored.version, ...data } });
  assert.equal((await plan({ action: "plan_save", channel: "x", parts: ["Other"], linkLast: false, tracked: false, plannedAt: null, item: stored.itemId })).status(), 409, "approved words stay locked");
  assert.equal((await plan({ action: "plan_time", version: 1, plannedAt: null })).status(), 409);
  assert.equal((await plan({ action: "plan_time", plannedAt: null, extra: 1 })).status(), 400);
  await btn("Open the X post about Building the Halcyon").click();
  await page.getByText("Visitors can open this page.").waitFor({ timeout: 90000 });
  const link = page.getByRole("textbox", { name: "Link to your X post" });
  await link.fill("https://x.com/cryptic");
  await btn("Save the post link").click();
  await page.getByText("Paste the link to your X post.").waitFor();
  const postId = String(Date.now());
  await link.fill("https://twitter.com/cryptic/status/" + postId + "?s=20");
  await btn("Save the post link").click();
  await page.getByText("Post link saved.").waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Open the X post" }).getAttribute("href"),
    "https://x.com/cryptic/status/" + postId,
  );
  const reply = new URL(await page.getByRole("link", { name: "Open reply 1 on X" }).getAttribute("href"));
  assert.equal(reply.searchParams.get("in_reply_to"), postId);
  assert.equal(reply.searchParams.get("url"), liveOrigin + "/releases/" + slug);
  await page.getByText("On X", { exact: true }).waitFor();
  // Facebook: the same words again, with a counted link in the first comment.
  await btn("Prepare a post about Building the Halcyon").click();
  await btn("Facebook").click();
  await btn("Add a first comment").click();
  await page.getByRole("textbox", { name: "First comment for Facebook" }).fill("Full story:");
  await page.getByRole("checkbox", { name: "Put the link in the first comment" }).check();
  await page.getByRole("checkbox", { name: "Count visits from this post" }).check();
  await page.getByText("Saved", { exact: true }).waitFor();
  await btn("Approve these words").click();
  await page.getByText("Approved. These exact words are locked.").waitFor();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: operator });
  const pasted = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, "");
  await btn("Copy the post").click();
  await page.getByText("Copied. Paste it into a new Facebook post.").waitFor();
  assert.equal(await pasted(), "Building the Halcyon\n\nHow a shield pulse reads in the v10 gameplay study.");
  await btn("Copy the first comment").click();
  await page.getByText("Copied. Paste it as the first comment.").waitFor();
  assert.equal(await pasted(), "Full story:\n\n" + liveOrigin + "/releases/" + slug + "?utm_source=facebook&utm_medium=social&utm_campaign=" + slug);
  await btn("Edit again").click();
  await page.getByText("You can edit the words again.").waitFor();
  // A calendar drag keeps the time, and unplanned posts start at ten.
  const day = page.locator("ol > li").filter({ has: page.locator('time[datetime="' + soon + '"]') }).first();
  if (await day.count()) {
    await page.getByRole("button", { name: /No time yet · Facebook/ }).dragTo(day);
    await page.getByText(/^Moved to .*10:00/).waitFor();
  }
  await page.getByRole("heading", { level: 2, name: /^[A-Z][a-z]+ \d{4}$/ }).evaluate((e) => e.scrollIntoView({ block: "start" }));
  for (const [name, width] of [["desktop", 1440], ["mobile", 390]]) {
    await page.setViewportSize({ width, height: 960 });
    await accessibility("social-calendar-" + name);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await btn("Discard this post").click();
  await btn("Yes, discard this post").click();
  await page.getByText("Discarded the Facebook post.").waitFor();
  await btn("Prepare a post about Singularis: Vertical Slice").click();
  await page.getByText("Visitors can open this page.").waitFor({ timeout: 90000 });
  await btn("Approve these words").click();
  await page.getByText("Approved. These exact words are locked.").waitFor();
  const productLink = new URL(await page.getByRole("link", { name: "Open X with this post" }).getAttribute("href"));
  assert.equal(productLink.searchParams.get("url"), liveOrigin + "/products/singularis");
  await btn("Close this post").click();
  const social = (data) => post({ requestId: randomUUID(), ...data });
  assert.equal((await social({ action: "post", id: result.item.id, channel: "x", url: "https://example.com/1" })).status(), 422);
  assert.equal((await social({ action: "post", release: "platform-devlog-01", channel: "x", url: "https://x.com/a/status/12345" })).status(), 400, "member releases are never offered");
  assert.equal((await (await context.request.get(api + "?action=page&slug=not-a-real-page", { headers, timeout: 90000 })).json()).page, "missing");
  await page.getByRole("heading", { level: 2, name: /^Saved posts/ }).evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: dir + "/social-saved.png", animations: "disabled" });
  await tool("Stories").click();
  await idle();
  await btn("Building the Halcyon").click();
  await action("Revise");
  await input("Community").uncheck();
  const updated = page.waitForResponse((r) => r.request().method() === "POST" && r.url().startsWith(api));
  await btn("Save draft").click();
  assert.equal((await updated).status(), 200);
  await idle();
  await action("Submit for review");
  await action("Approve");
  await action("Commit revision");
  await action("Publish");
  const community = await (await context.request.get(site + "/community")).text();
  assert.ok(
    !community.includes(slug),
    "Community still references revision after removal. Listing present: " +
      community.includes('href="/releases/' + slug + '"'),
  );
  assert.ok((await (await context.request.get(site + "/products/singularis")).text()).includes(slug));
  await action("Unpublish");
  assert.equal((await context.request.get(url)).status(), 404);
  await tool("Overview").click();
  await idle();
  await page.getByRole("button", { name: /^Posts to remove \(1\)/ }).click();
  await page.getByText("This page is no longer public.").waitFor();
  await idle();
  await accessibility("social-remove");
  await btn("Mark as removed").click();
  await page.getByText("Marked as removed. This only updates the record.").waitFor();
  assert.equal(await page.getByText("This page is no longer public.").count(), 0);
  await tool("Stories").click();
  await idle();
  await btn("Building the Halcyon").click();
  assert.equal((await context.request.get(capture)).status(), 404);
  await action("Publish");
  assert.equal((await context.request.get(url)).status(), 200);
  await action("Unpublish");
  await action("Archive");
  await btn("Inspect revision 1").click();
  const restored = await action("Restore revision");
  assert.equal(restored.status, "draft");
  assert.deepEqual(restored.document, published.document);
  const duplicate = {
    ...base,
    version: restored.version,
    action: "save",
    document: restored.document,
    requestId: randomUUID(),
  };
  const concurrent = await Promise.all([post(duplicate), post({ ...duplicate, requestId: randomUUID() })]);
  assert.deepEqual(concurrent.map((r) => r.status()).sort(), [200, 409]);
  assert.equal((await post(duplicate)).status(), concurrent[0].status());
  const history = await (
    await context.request.get(api + "?action=history&id=" + restored.id, { headers })
  ).json();
  assert.ok(history.events.some((event) => event.action === "restore"));
  await tool("Publishing queue").click();
  await idle();
  await accessibility("queue");
  await tool("Stories").click();
  await idle();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { level: 1, name: "Stories" }).waitFor();
  await input("Title or slug").fill(slug);
  await btn("Search").click();
  await idle();
  assert.equal(await btn("Building the Halcyon").count(), 1);
  await tool("History").click();
  await idle();
  await accessibility("history");
  await input("Action").selectOption("archive");
  await btn("Filter history").click();
  await idle();
  await page.getByRole("heading", { level: 2, name: "All activity (1)" }).waitFor();
  assert.equal(await page.locator("main ol > li").count(), 1);
  for (const [name, width] of [["Releases", 1440], ["Connections", 1440], ["Releases", 390], ["Connections", 390]]) {
    await page.setViewportSize({ width: 1440, height: 960 });
    await tool(name).click();
    await idle();
    await page.setViewportSize({ width, height: 960 });
    await accessibility(name.toLowerCase() + "-" + width);
  }
  assert.equal(await page.getByRole("link", { name: "Open Jira" }).getAttribute("rel"), "noreferrer");
  await page.getByText("No membership figures are connected").waitFor();
  await page.setViewportSize({ width: 1440, height: 960 });
  console.log("PASS publication, delivery, recovery, concurrency and idempotence");
} catch (e) {
  if (page && !page.isClosed()) {
    console.log(
      (
        await page
          .locator("body")
          .innerText({ timeout: 3000 })
          .catch(() => "")
      ).slice(0, 620),
    );
    await page.screenshot({ path: dir + "/failure.png", timeout: 5000 }).catch(() => {});
  }
  throw e;
} finally {
  await browser?.close();
  liveSite.close();
  liveSite.closeAllConnections();
  await provider.close();
  if (server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([once(server, "exit"), delay(2000)]);
  }
}
