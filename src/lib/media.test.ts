import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startStore, storeEnv } from "../../tests/object-store.mjs";
import { fileResponse, finishUpload, publicImage, startUpload } from "./creator-files.ts";
import { PART_SIZE } from "./creator-library.ts";
import { type Document, emptyDocument, issues, libraryMediaId, mediaInfo, placeLine, project, validCreatorDraft, validDocument, withoutMedia } from "./editorial.ts";
import { bytesSource, compareStores, copyMissing, mediaLink, mediaPlaces, mediaStoresOnline, readMedia, removeMedia, saveMedia } from "./media-stores.ts";
import { putObject, signedLink } from "./object-store.ts";
import { exportStory, removeStory } from "./story-export.ts";
import { clock, largestSize, readCaptions, rungs, studioVideoId } from "./video.ts";

const id = "44444444-4444-4444-8444-444444444444";
const actor = "11111111-1111-4111-8111-111111111111";
const text = (value: Uint8Array | null) => value && Buffer.from(value).toString();

async function stores(run: (a: Awaited<ReturnType<typeof startStore>>, b: Awaited<ReturnType<typeof startStore>>, root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "media-stores-"));
  const a = await startStore({ folder: path.join(root, "a"), keyId: "one", secret: "first" });
  const b = await startStore({ folder: path.join(root, "b"), keyId: "two", secret: "second", region: "us-west-004" });
  const env: Record<string, string> = storeEnv(a, b);
  Object.assign(process.env, env);
  try {
    await run(a, b, root);
  } finally {
    for (const name of Object.keys(env)) delete process.env[name];
    await Promise.all([a.stop(), b.stop()]);
    await rm(root, { recursive: true, force: true });
  }
}

test("private links match the published AWS example", () => {
  const store = { endpoint: "https://examplebucket.s3.amazonaws.com", region: "us-east-1", keyId: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
  assert.match(
    signedLink(store, "GET", "", "test.txt", { seconds: 86400, now: new Date("2013-05-24T00:00:00Z") }),
    /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/,
  );
});

test("media storage stays off until both stores are complete and separate", () => {
  const side = (name: string) => ({ endpoint: "https://" + name + ".example.com", region: "auto", keyId: "k", secret: "s" });
  const env: Record<string, string> = storeEnv(side("one"), side("two"));
  const withEnv = (change: Record<string, string>, check: () => void) => {
    Object.assign(process.env, env, change);
    try {
      check();
    } finally {
      for (const name of Object.keys(env)) delete process.env[name];
    }
  };
  assert.equal(mediaPlaces(), null);
  withEnv({}, () => assert.ok(mediaPlaces() && mediaStoresOnline()));
  withEnv({ MEDIA_BACKUP_SECRET: "" }, () => assert.equal(mediaPlaces(), null));
  withEnv({ MEDIA_PRIMARY_ENDPOINT: "http://one.example.com" }, () => assert.equal(mediaPlaces(), null, "no unencrypted storage"));
  withEnv({ MEDIA_PRIMARY_PRIVATE_BUCKET: "public" }, () => assert.equal(mediaPlaces(), null, "private files need their own bucket"));
});

test("files get two copies, and one store can fail without losing access", () =>
  stores(async (a, b) => {
    await saveMedia("private", "files/a b/ü.txt", bytesSource(Buffer.from("two copies")), "text/plain", { both: true });
    assert.deepEqual((await compareStores())?.missing, []);
    const link = (await mediaLink("private", "files/a b/ü.txt", 60))!;
    assert.equal(await (await fetch(link)).text(), "two copies");
    assert.equal((await fetch(link.replace("files", "filez"))).status, 403, "a link opens one file");
    assert.equal((await fetch(link.split("?")[0])).status, 403, "private files need a link");
    assert.equal((await fetch(link, { method: "DELETE" })).status, 403, "a reading link can't delete");
    await a.stop();
    assert.equal(text(await readMedia("private", "files/a b/ü.txt")), "two copies");
    assert.ok((await mediaLink("private", "files/a b/ü.txt", 60))!.startsWith(b.endpoint));
    await assert.rejects(saveMedia("private", "files/x", bytesSource(Buffer.from("x")), "text/plain", { both: true }));
    await saveMedia("private", "files/late", bytesSource(Buffer.from("late")), "text/plain");
    await assert.rejects(removeMedia("private", ["files/late"]), "removal needs both stores");
    await a.start();
    const gap = await compareStores();
    assert.ok(gap?.missing.some((m) => m.key === "files/late" && m.on === "primary"));
    await copyMissing();
    assert.deepEqual((await compareStores())?.missing, []);
    await b.stop();
    assert.equal(text(await readMedia("private", "files/late")), "late");
    await b.start();
  }));

test("a busy store is asked again, for the upload and for the check that it arrived", () =>
  stores(async (a, b) => {
    a.busy.push("PUT", "PUT", "HEAD");
    b.busy.push("HEAD", "HEAD", "HEAD");
    await saveMedia("public", "stories/x/busy.txt", bytesSource(Buffer.from("kept")), "text/plain", { both: true });
    assert.deepEqual([a.busy, b.busy], [[], []]);
    assert.deepEqual((await compareStores())!.stores.map((s) => s.files), [1, 1]);
  }));

test("a large file is sent in checked pieces and comes back whole", () =>
  stores(async () => {
    const big = Buffer.alloc(70 * 1024 * 1024, "halcyon ");
    big.write("end", big.length - 3);
    let sent = 0;
    await saveMedia("public", "videos/big.mp4", bytesSource(big), "video/mp4", { both: true, progress: (n) => (sent += n) });
    assert.equal(sent, big.length * 2);
    assert.ok(big.equals((await readMedia("public", "videos/big.mp4"))!));
    const { store, buckets } = mediaPlaces()![0];
    await assert.rejects(putObject(store, buckets.public, "short", { size: 9, read: async () => Buffer.from("four") }, { type: "text/plain" }), /incomplete/);
  }));

test("creator uploads go straight to private storage with a fixed size", () =>
  stores(async (a) => {
    const upload = "22222222-2222-4222-8222-222222222222";
    const body = Buffer.alloc(PART_SIZE + 3, "a");
    assert.equal(await startUpload(actor, upload, 51 * 1024 * 1024), null);
    await assert.rejects(startUpload("../x", upload, 5));
    const { links } = (await startUpload(actor, upload, body.length))!;
    assert.equal(links!.length, 2);
    assert.equal((await fetch(links![1], { method: "PUT", body: "too long" })).status, 403);
    await fetch(links![0], { method: "PUT", body: body.subarray(0, PART_SIZE) });
    await fetch(links![1], { method: "PUT", body: body.subarray(PART_SIZE) });
    const done = await finishUpload(actor, upload, 2, "notes.txt");
    assert.ok("file" in done && done.file.bytes === body.length);
    assert.ok(!(await compareStores())!.missing.length);
    assert.ok("error" in (await finishUpload(actor, upload, 2, "notes.txt")), "an upload is used once");
    const direct = await fileResponse(done.file, new Request("http://localhost/"), true, true);
    assert.equal(direct.status, 302);
    const file = await fetch(direct.headers.get("location")!);
    assert.match(file.headers.get("content-disposition")!, /^attachment/);
    assert.ok(body.equals(Buffer.from(await file.arrayBuffer())));
    const through = await fileResponse(done.file, new Request("http://localhost/", { headers: { range: "bytes=-3" } }));
    assert.equal(through.status, 206);
    assert.equal(await through.text(), "aaa");
    assert.ok(!a.requests.some((r) => r.bucket === "public" && r.key), "nothing reaches the public bucket");
  }));

test("a studio video matches its audience, and creators can't attach one", () => {
  const open = studioVideoId("public", id);
  const closed = studioVideoId("members", id);
  assert.equal(mediaInfo(open)?.viewers, "public");
  assert.equal(mediaInfo("stream:everyone:" + id), null);
  const story = (media: string, audience: string) => ({
    ...emptyDocument(), title: "Story", slug: "story", variants: { public: "Text", member: "More" },
    media: [{ id: media, audience, alt: "Overture", credit: "Studio", transcript: "" }],
  });
  assert.ok(validDocument(story(open, "public")) && validDocument(story(closed, "member")));
  assert.ok(!validDocument(story(closed, "public")) && !validDocument(story(open, "member")));
  assert.ok(!validCreatorDraft(story(open, "public")));
  assert.ok(!issues(story(open, "public")).join(" ").includes("Match media"), "the transcript comes from the captions");
});

test("captions become clean text and a transcript", () => {
  const good = readCaptions("1\r\n00:00:01,000 --> 00:00:02,500\r\n<b>Fish & chips</b>\r\n\r\n2\r\n00:00:09,000 --> 00:00:10,000\r\nLater <script>x</script>\r\n", 60);
  assert.ok("vtt" in good);
  assert.match(good.vtt, /^WEBVTT\n\n00:00:01\.000 --> 00:00:02\.500\nFish &amp; chips\n/);
  assert.equal(good.transcript, "Fish & chips\n\nLater x");
  for (const bad of ["", "WEBVTT\n\nNo time here", "WEBVTT\n\n00:05.000 --> 00:01.000\nBackwards", "WEBVTT\n\n01:30:00.000 --> 01:30:02.000\nLate"])
    assert.ok("error" in readCaptions(bad, 60), bad);
  assert.ok("vtt" in readCaptions("WEBVTT\n\n01:29:58.000 --> 01:29:59.000 line:0\nThe end", 5400));
});

test("quality levels fit the video, and 90 minutes stays within a known size", () => {
  assert.deepEqual(rungs(3840, 2160).map((r) => [r.width, r.height]), [[1920, 1080], [1280, 720], [854, 480]]);
  assert.deepEqual(rungs(1080, 1920).map((r) => r.width), [1080, 720, 480]);
  assert.deepEqual(rungs(960, 672).map((r) => [r.width, r.height]), [[960, 672], [686, 480]]);
  assert.deepEqual(rungs(1600, 900).map((r) => r.height), [900, 720, 480]);
  assert.deepEqual(rungs(640, 360).map((r) => r.height), [360]);
  assert.ok(largestSize(5400, rungs(1920, 1080)) < 7 * 1024 ** 3);
  assert.equal(clock(5400), "1:30:00");
  assert.equal(clock(65), "1:05");
});

test("sound for the live site goes to both stores and leaves them when the story is taken down", () =>
  stores(async (a, b) => {
    const upload = "22222222-2222-4222-8222-222222222222";
    const { links } = (await startUpload(actor, upload, 7))!;
    await fetch(links![0], { method: "PUT", body: "ID3song" });
    const done = await finishUpload(actor, upload, 1, "theme.mp3");
    assert.ok("file" in done);
    const document = {
      ...emptyDocument(), title: "Hum", slug: "hum", summary: "S", author: "Studio", classifications: ["Production"], destinations: ["community"],
      rights: "owned" as const, disclosure: "cleared" as const, provenance: "Own", variants: { public: "Listen." },
      media: [{ id: libraryMediaId("audio", id, 1), audience: "public", alt: "Hum", credit: "Pilot", transcript: "A hum" }],
    };
    const source = { document, revision: 1, publishedAt: "2026-12-25T12:00:00Z" };
    await b.stop();
    assert.match((await exportStory(source, async () => done.file))!, /One of the two media stores/);
    await b.start();
    assert.equal(await exportStory(source, async () => done.file), null);
    const [story] = await (await fetch(`${b.endpoint}/public/stories/list.json`)).json();
    const { file, src } = story.sections[0].media[0];
    assert.equal(src, undefined);
    for (const store of [a, b]) assert.equal(await (await fetch(`${store.endpoint}/public/${file}`)).text(), "ID3song");
    const missing = { ...document, media: [{ id: studioVideoId("public", id), audience: "public", alt: "Film", credit: "Studio", transcript: "" }] };
    assert.match((await exportStory({ ...source, document: missing }, async () => null))!, /video in this story is unavailable/);
    assert.equal(await removeStory("hum"), null);
    for (const store of [a, b]) assert.equal((await fetch(`${store.endpoint}/public/${file}`)).status, 404);
    await assert.rejects(publicImage({ ...done.file, hash: "0".repeat(64) }));
  }));

test("pictures sit where the writer puts them, and only in their own section", () => {
  const item = (name: string, audience: string) => ({ id: studioVideoId(audience === "public" ? "public" : "members", name.repeat(8) + "-" + id.slice(9)), audience, alt: "A", credit: "C", transcript: "" });
  const d: Document = {
    ...emptyDocument(), title: "T", slug: "t", media: [item("1", "public"), item("2", "member"), item("3", "public")],
    variants: { public: "One\n[Media 3]\nTwo\n[media 1]\n[Media 2]", member: "More\n[Media 2]" },
  };
  const check = (value: typeof d) => issues(value).some((issue) => issue.includes("[Media]"));
  const [open] = project(d, ["public"]).sections;
  assert.deepEqual(open.blocks.map((b) => b.text), ["One", d.media[2].id, "Two", d.media[0].id], "the member video is never named in the public section");
  assert.ok(check(d));
  const fixed = { ...d, variants: { ...d.variants, public: "One\n[Media 3]\nTwo\n[media 1]" } };
  assert.ok(!check(fixed));
  const without = { ...fixed, ...withoutMedia(fixed, d.media[0].id) };
  assert.equal(without.variants.public, "One\n[Media 2]\nTwo");
  assert.equal(without.variants.member, "More\n[Media 1]");
  assert.ok(!check(without));
  assert.ok(check({ ...fixed, variants: { ...fixed.variants, public: "[Media 9]" } }));
  assert.equal(placeLine("One\n\nTwo", "[Media 1]", 1), "One\n\n[Media 1]\n\nTwo");
  assert.equal(placeLine("One\n\n[Media 1]\n\nTwo", "[Media 1]", 17), "One\n\nTwo\n\n[Media 1]", "moving a line never leaves a second one");
});

test("a shared link shows the still of a public video, never a members one", async () => {
  const { publicPoster } = await import("./video.ts");
  const before = process.env.NEXT_PUBLIC_MEDIA_PRIMARY_URL;
  process.env.NEXT_PUBLIC_MEDIA_PRIMARY_URL = "https://cdn.example.com/";
  assert.equal(publicPoster(studioVideoId("public", id)), `https://cdn.example.com/videos/${id}/poster.webp`);
  assert.equal(publicPoster(studioVideoId("members", id)), undefined);
  assert.equal(publicPoster("sin-orbital-ring"), undefined);
  if (before === undefined) delete process.env.NEXT_PUBLIC_MEDIA_PRIMARY_URL;
  else process.env.NEXT_PUBLIC_MEDIA_PRIMARY_URL = before;
});
