import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { creatorLibraryEnabled, fileResponse, finishUpload, savePart } from "./creator-files.ts";
import { cleanFileName, detailIssues, detectFile, emptyDetails, FILE_TYPES, PART_SIZE, validDetails } from "./creator-library.ts";
import { startStore, storeEnv } from "../../tests/object-store.mjs";
import { emptyDocument, issues, libraryMediaId, mediaInfo, validCreatorDraft, validDocument } from "./editorial.ts";
import { loadStories } from "./site-stories.ts";
import { exportedStories, exportStory, protectedText, publicStory, removeStory } from "./story-export.ts";

const bytes = (value: string) => new Uint8Array(Buffer.from(value, "latin1"));
const actor = "11111111-1111-4111-8111-111111111111";
const upload = "22222222-2222-4222-8222-222222222222";
const asset = "33333333-3333-4333-8333-333333333333";

async function folders(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "creator-library-"));
  process.env.CREATOR_FILES_DIR = path.join(root, "files");
  try {
    await run(root);
  } finally {
    delete process.env.CREATOR_FILES_DIR;
    await rm(root, { recursive: true, force: true });
  }
}

test("a file needs a known name and matching content", () => {
  assert.deepEqual(detectFile("Ship.PNG", bytes("\x89PNG\r\n\x1a\n")), { kind: "image", mime: "image/png" });
  assert.equal(detectFile("ship.png", bytes("<html>")), null);
  assert.equal(detectFile("ship.svg", bytes("<svg>")), null);
  assert.equal(detectFile("page.html", bytes("<html>")), null);
  assert.equal(detectFile("ship.constructor", bytes("x")), null);
  assert.equal(detectFile("notes.txt", bytes("a\0b")), null);
  assert.ok(!Object.values(FILE_TYPES).some((type) => /html|svg|javascript/.test(type.mime)));
  assert.equal(cleanFileName("../../secret/ship\u202Egnp.exe\n.png"), "ship_gnp.exe_.png");
});

test("rights and origin must be complete before review", () => {
  const details = { ...emptyDetails(), title: "Ship", description: "A ship", credit: "Pilot", origin: "generated" };
  assert.ok(validDetails(details));
  assert.ok(!validDetails({ ...details, extra: "x" }));
  assert.ok(!validDetails({ ...details, title: "<b>" }));
  const missing = detailIssues("audio", details).join(" ");
  for (const text of ["transcript", "tools", "source material", "rights owner", "license", "proof"]) assert.match(missing, new RegExp(text));
  assert.deepEqual(
    detailIssues("image", { ...details, origin: "human", rightsOwner: "Pilot", rightsLicense: "Own", rightsProof: "Layers" }),
    [],
  );
});

test("stories accept exact creator asset versions, and creators cannot attach studio media", () => {
  const id = libraryMediaId("image", asset, 2);
  assert.equal(mediaInfo(id)?.kind, "image");
  for (const bad of ["image:" + asset, "3d:" + asset + ":1", "image:" + asset + ":0", "image:../x:1", "constructor"]) assert.equal(mediaInfo(bad), null);
  const media = { id, audience: "public", alt: "A ship", credit: "Pilot", transcript: "" };
  const draft = { ...emptyDocument(), title: "Story", slug: "story", variants: { public: "Text" }, media: [media] };
  assert.ok(validDocument(draft) && validCreatorDraft(draft));
  assert.ok(!validCreatorDraft({ ...draft, media: [{ ...media, id: "sin-identity" }] }));
  assert.ok(!validDocument({ ...draft, property: "lifa" }));
  assert.match(issues({ ...draft, media: [{ ...media, audience: "member" }] }, "proposal").join(" "), /Match media/);
});

test("uploads join in order, are named by content and are served safely", () =>
  folders(async (root) => {
    assert.ok(creatorLibraryEnabled());
    const text = "a".repeat(PART_SIZE) + "end";
    assert.equal(await savePart(actor, upload, 1, bytes("end")), true);
    assert.equal(await savePart(actor, upload, 0, bytes("a".repeat(PART_SIZE))), true);
    assert.equal(await savePart(actor, upload, 13, bytes("x")), false);
    await assert.rejects(savePart("../x", upload, 0, bytes("x")));
    const done = await finishUpload(actor, upload, 2, "notes.txt");
    assert.ok("file" in done);
    assert.equal(done.file.bytes, text.length);
    assert.deepEqual(await readdir(path.join(root, "files", "uploads", actor)), []);
    const whole = await fileResponse(done.file, new Request("http://localhost/"));
    assert.match(whole.headers.get("content-disposition")!, /^attachment/);
    assert.equal(whole.headers.get("x-content-type-options"), "nosniff");
    assert.match(whole.headers.get("content-security-policy")!, /sandbox/);
    await whole.arrayBuffer();
    const part = await fileResponse(done.file, new Request("http://localhost/", { headers: { range: "bytes=-3" } }));
    assert.equal(part.status, 206);
    assert.equal(await part.text(), "end");
    assert.equal((await fileResponse({ ...done.file, hash: "../../etc" }, new Request("http://localhost/"))).status, 404);
    await savePart(actor, upload, 0, bytes("<html>"));
    assert.ok("error" in (await finishUpload(actor, upload, 1, "ship.png")));
    assert.ok("error" in (await finishUpload(actor, upload, 1, "ship.png")), "an upload is used once");
  }));

test("library files stay off without a private folder", () => assert.equal(creatorLibraryEnabled(), false));

const live = () => ({
  ...emptyDocument(),
  title: "Halcyon",
  slug: "halcyon",
  summary: "Summary",
  author: "Studio",
  classifications: ["Production"],
  destinations: ["community", "myhome"],
  rights: "owned" as const,
  disclosure: "cleared" as const,
  provenance: "Private sourcing record",
  variants: { public: "Everyone can read this.", member: "Members read this secret line." },
  media: [
    { id: "sin-identity", audience: "public", alt: "Art", credit: "Studio", transcript: "" },
    { id: "sin-pulse-v10", audience: "member", alt: "Hidden capture", credit: "Studio", transcript: "" },
  ],
});

test("the live site gets the public part only", () =>
  folders(async (root) => {
    const a = await startStore({ folder: path.join(root, "a"), keyId: "one", secret: "first" });
    const b = await startStore({ folder: path.join(root, "b"), keyId: "two", secret: "second" });
    const env = storeEnv(a, b);
    Object.assign(process.env, env);
    try {
    const source = { document: live(), revision: 3, publishedAt: "2026-12-24T03:00:00Z" };
    assert.equal(await exportStory(source, async () => null), null);
    const raw = await (await fetch(`${a.endpoint}/public/stories/list.json`)).text();
    const [story] = JSON.parse(raw);
    assert.equal(story.locked, false);
    assert.deepEqual(story.destinations, ["community"]);
    assert.equal(story.sections[0].media[0].src, "/images/singularis.png");
    for (const hidden of ["secret line", "Private sourcing", "sin-pulse", "Hidden capture", "member"]) assert.ok(!raw.includes(hidden), hidden);
    assert.deepEqual(await exportedStories(), [{ slug: "halcyon", title: "Halcyon", revision: 3 }]);
    // Protected words that leak into a public field stop the export and change nothing.
    const leak = { ...live(), summary: "Members read this secret line." };
    assert.ok(protectedText(leak, publicStory(leak, 4, source.publishedAt)));
    assert.match((await exportStory({ ...source, document: leak, revision: 4 }, async () => null))!, /protected text/);
    const uncleared = { ...live(), media: [{ id: libraryMediaId("image", asset, 1), audience: "public", alt: "Ship", credit: "Pilot", transcript: "" }] };
    assert.match((await exportStory({ ...source, document: uncleared, revision: 5 }, async () => null))!, /cleared/);
    assert.equal((await exportedStories())[0].revision, 3);
    assert.match((await exportStory({ ...source, document: { ...live(), variants: { member: "Only members." }, media: [] } }, async () => null))!, /Public section/);
    // One store down: the change is refused, and visitors still get the list from the store that answers.
    await a.stop();
    assert.match((await removeStory("halcyon"))!, /One of the two media stores/);
    await a.start();
    assert.equal((await loadStories())![0].slug, "halcyon");
    await a.stop();
    await b.stop();
    assert.equal((await loadStories())![0].slug, "halcyon", "the last good list");
    await Promise.all([a.start(), b.start()]);
    assert.equal(await removeStory("halcyon"), null);
    assert.deepEqual(await exportedStories(), []);
    assert.deepEqual(await loadStories(), []);
    assert.match((await removeStory("../halcyon"))!, /can’t be found/);
    } finally {
      for (const name of Object.keys(env)) delete process.env[name];
      await Promise.all([a.stop(), b.stop()]);
    }
    assert.match((await exportStory({ document: live(), revision: 1, publishedAt: "2026-12-24T03:00:00Z" }, async () => null))!, /isn’t set up/);
  }));
