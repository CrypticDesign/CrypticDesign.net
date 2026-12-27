import assert from "node:assert/strict";
import test from "node:test";
import {
  calendarFile, facebookText, fromStudioTime, monthDays, nextMonth, partLength, partText, postAddress, postChecks, postLength, postLink, shareOrigin,
  studioDay, studioTime, suggestPost, xComposer, xLength, xPart, type Plan, type Words,
} from "./social.ts";
import { protectedWords } from "./story-export.ts";
import { emptyDocument } from "./editorial.ts";

const url = "https://crypticdesign.net/releases/a-story";

test("X length counts links as 23 and wide characters as 2", () => {
  assert.equal(xLength("Hello’s"), 7);
  assert.equal(xLength("星 " + "https://example.com/a-very-long-address-that-does-not-matter"), 26);
  assert.equal(postLength("x", "Hello", url), 29);
});
test("suggested text fits, ends on a word and keeps short copy whole", () => {
  assert.equal(suggestPost("x", { title: "Title", summary: "Summary." }, url), "Title\n\nSummary.");
  const long = suggestPost("x", { title: "Title", summary: "word ".repeat(200) }, url);
  assert.ok(postLength("x", long, url) <= 280 && long.endsWith("word…"));
});
test("composers keep the text and link exact", () => {
  const composer = new URL(xComposer("50% + more\n\n& “this”", url));
  assert.equal(composer.origin + composer.pathname, "https://x.com/intent/tweet");
  assert.equal(composer.searchParams.get("text"), "50% + more\n\n& “this”");
  assert.equal(composer.searchParams.get("url"), url);
  assert.equal(facebookText(" Hi ", url), "Hi\n\n" + url);
});
test("only addresses of single posts are accepted, without tracking", () => {
  assert.equal(postAddress("x", " https://twitter.com/cryptic/status/1234567890?s=20 "), "https://x.com/cryptic/status/1234567890");
  assert.equal(
    postAddress("facebook", "https://m.facebook.com/story.php?story_fbid=99&id=7&mibextid=abc#x"),
    "https://www.facebook.com/story.php?story_fbid=99&id=7",
  );
  assert.equal(postAddress("facebook", "https://www.facebook.com/cryptic/posts/pfbid0abc/"), "https://www.facebook.com/cryptic/posts/pfbid0abc");
  for (const [channel, value] of [
    ["x", "https://x.com/cryptic"],
    ["x", "http://x.com/cryptic/status/1234567890"],
    ["x", "https://x.com.example.com/cryptic/status/1234567890"],
    ["x", "javascript:alert(1)"],
    ["facebook", "https://www.facebook.com/cryptic"],
    ["facebook", "https://www.facebook.com/photo.php"],
    ["facebook", "https://x.com/cryptic/status/1234567890"],
    ["other", "https://x.com/cryptic/status/1234567890"],
    ["x", undefined],
  ])
    assert.equal(postAddress(channel as string, value), null, String(value));
});
test("posts link to the live site unless a loopback test address is set", () => {
  assert.equal(shareOrigin(undefined), "https://crypticdesign.net");
  assert.equal(shareOrigin("https://example.com"), "https://crypticdesign.net");
  assert.equal(shareOrigin("http://localhost:3375"), "http://localhost:3375");
});

const words = (change: Partial<Words> = {}): Words => ({ channel: "x", parts: ["Hello"], linkLast: false, tracked: false, ...change });
test("a thread keeps its link in one place and replies go under the first post", () => {
  const thread = words({ parts: ["One", "Two"], linkLast: true });
  assert.deepEqual([partLength(thread, 0, url), partLength(thread, 1, url)], [3, 27]);
  assert.equal(partText(thread, 0, url), "One");
  assert.equal(partText(thread, 1, url), "Two\n\n" + url);
  const reply = new URL(xPart(thread, 1, url, "https://x.com/cryptic/status/1234567890"));
  assert.equal(reply.searchParams.get("in_reply_to"), "1234567890");
  assert.equal(reply.searchParams.get("url"), url);
  const first = new URL(xPart(thread, 0, url));
  assert.ok(!first.searchParams.has("url") && !first.searchParams.has("in_reply_to"));
});
test("counted links name the campaign and nobody", () => {
  assert.equal(postLink(url, "x", false), url);
  assert.equal(postLink(url, "facebook", true), url + "?utm_source=facebook&utm_medium=social&utm_campaign=a-story");
  assert.equal(partLength(words({ tracked: true }), 0, url), partLength(words(), 0, url), "X counts every link the same");
});
test("checks stop unfinished, long and repeated posts, and only advise on style", () => {
  const stops = (value: Words, others?: Parameters<typeof postChecks>[2]) => postChecks(value, url, others).filter((c) => c.stop).map((c) => c.text);
  assert.deepEqual(postChecks(words(), url), []);
  assert.deepEqual(stops(words({ parts: ["a".repeat(258)] })), ["This post is 2 characters too long."]);
  assert.match(stops(words({ parts: ["Hello", " "] }))[0], /^Reply 1 has no words yet/);
  assert.deepEqual(stops(words({ parts: ["Hello", ""], linkLast: true })), [], "a last reply can be the link alone");
  assert.match(stops(words({ parts: ["[Test caption: replace]"] }))[0], /still has/);
  assert.match(stops(words({ parts: ["hello  "] }), [{ parts: ["Hello"], channel: "x", status: "posted" }])[0], /already posted/);
  assert.deepEqual(stops(words(), [{ parts: ["Hello"], channel: "facebook", status: "posted" }]), []);
  assert.deepEqual(postChecks(words({ parts: ["#one #two #three THIS IS VERY LOUD TODAY FOLKS"] }), url).map((c) => c.stop), [false, false]);
});
test("times follow the studio clock through both clock changes", () => {
  assert.equal(fromStudioTime("2026-12-28T10:00"), "2026-12-28T16:00:00.000Z");
  assert.equal(fromStudioTime("2027-07-04T10:00"), "2027-07-04T15:00:00.000Z");
  assert.equal(fromStudioTime("2027-03-14T01:59"), "2027-03-14T07:59:00.000Z");
  assert.equal(fromStudioTime("2027-03-14T03:00"), "2027-03-14T08:00:00.000Z");
  assert.equal(fromStudioTime("2027-11-07T03:00"), "2027-11-07T09:00:00.000Z");
  for (const local of ["2026-12-31T23:30", "2027-03-14T12:00", "2027-11-07T12:00"]) assert.equal(studioTime(fromStudioTime(local)!), local);
  assert.equal(studioDay("2027-01-01T03:00:00Z"), "2026-12-31");
  assert.equal(fromStudioTime("2026-13-01T10:00"), null);
  assert.equal(fromStudioTime("soon"), null);
});
test("a month shows whole weeks", () => {
  const days = monthDays("2026-12");
  assert.deepEqual([days[0], days.at(-1), days.length], ["2026-11-29", "2027-01-02", 35]);
  assert.equal(monthDays("2027-02").length, 35);
  assert.equal(monthDays("2026-08").length, 42);
  assert.deepEqual([nextMonth("2026-12", 1), nextMonth("2026-01", -1)], ["2027-01", "2025-12"]);
});
test("calendar reminders carry the exact words", () => {
  const plan = { ...words({ parts: ["Look, a rocket; and a chair.\nWow " + "é".repeat(60)] }), id: "1", version: 3, title: "Lawn Chair", plannedAt: "2026-12-28T16:00:00Z" } as Plan;
  const file = calendarFile([plan, { ...plan, id: "2", plannedAt: null }], () => url, new Date("2026-12-25T00:00:00Z"));
  assert.equal(file.match(/BEGIN:VEVENT/g)?.length, 1);
  assert.ok(file.includes("DTSTART:20261228T160000Z\r\n"));
  assert.ok(file.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(file.replaceAll("\r\n ", "").includes("DESCRIPTION:Look\\, a rocket\\; and a chair.\\nWow " + "é".repeat(60) + "\\n\\n" + url));
});
test("no sentence from a protected section can leave in a post", () => {
  const d = { ...emptyDocument(), title: "T", variants: { public: "Everyone can read this sentence.", member: "The Halcyon has a hidden second seat. Everyone can read this sentence." } };
  assert.ok(protectedWords(d, "Psst: the halcyon has a hidden   SECOND seat!"));
  assert.ok(!protectedWords(d, "Everyone can read this sentence."));
});
