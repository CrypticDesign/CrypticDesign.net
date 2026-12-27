import test from "node:test";
import assert from "node:assert/strict";
import {
  blocks,
  emptyDocument,
  issues,
  validDocument,
  publishable,
  publishedDay,
  suggestSlug,
  validCreatorDraft,
  project,
  permittedAudiences,
  safeLink,
  BENEFITS,
  PATHS,
  DESTINATIONS,
} from "./editorial.ts";

const draft = {
  ...emptyDocument(),
  title: "Development",
  author: "Studio",
  slug: "building-the-halcyon",
  summary: "A test",
  destinations: ["community", "singularis.arcade"],
  classifications: ["Technology"],
  variants: { member: "full", insider: "extra", creator: "resource" },
  provenance: "Internal evidence",
  rights: "owned" as const,
  disclosure: "cleared" as const,
};
test("single contract checks destinations, ownership, clearance and required fields independently", () => {
  assert.deepEqual(Object.keys(PATHS).sort(), Object.keys(DESTINATIONS).sort());
  assert.deepEqual(issues(draft), []);
  assert.ok(publishable(draft));
  for (const change of [
    { rights: "pending" },
    { disclosure: "pending" },
    { author: "" },
    { property: "lifa" },
    { destinations: [] },
    { slug: "singularis-overture" },
    { destinations: ["unknown"] },
    { variants: { admin: "bad" } },
    { extra: "hidden" },
    { variants: { member: "<script>" } },
    { variants: { public: "[Try](javascript:bad)" } },
    { variants: {} },
    { media: [{ id: "sin-identity", audience: "member", alt: "Example", credit: "Studio", transcript: "" }] },
  ]) {
    assert.equal(publishable({ ...draft, ...change }), false);
  }
  assert.ok(validDocument({ ...emptyDocument(), title: "Saved", slug: "saved" }));
});
test("structured text has a closed set of blocks and safe link destinations", () => {
  assert.deepEqual(
    blocks("## Intro\nParagraph\n- Bullet\n❝ Quote\n[Article](/community)").map((b) => b.kind),
    ["heading", "paragraph", "bullet", "quote", "link"],
  );
  for (const url of [
    "//example.com",
    "javascript:alert(1)",
    "data:text/html,hi",
    "/\\example.com",
    "https://user@example.com",
  ])
    assert.equal(safeLink(url), false);
});
test("each supplement requires a current independent exact read grant", () => {
  const at = "2026-12-22T12:00:00Z";
  const grant = {
    memberId: "a",
    id: "g",
    source: "administration" as const,
    sourceId: "id",
    action: "read",
    resource: BENEFITS.member,
    revokedAt: null,
    revocationReason: null,
    createdAt: at,
    effectiveAt: at,
    expiresAt: null,
  };
  for (const patch of [
    { resource: "*" },
    { action: "*" },
    { memberId: "b" },
    { revokedAt: at },
    { expiresAt: at },
    { effectiveAt: "2030-01-01" },
  ])
    assert.deepEqual(permittedAudiences("a", [{ ...grant, ...patch }], at), ["public"]);
  const publicView = project(draft, ["public"]);
  assert.deepEqual(publicView.sections, []);
  assert.ok(!("provenance" in publicView));
  assert.ok(!("variants" in publicView));
  const limited = project(draft, permittedAudiences("a", [{ ...grant, resource: BENEFITS.creator }], at));
  assert.deepEqual(
    limited.sections.map((s) => s.audience),
    ["creator"],
  );
});

test("creator proposals cannot carry clearance, media, featured placement or another property", () => {
  const proposal = { ...draft, rights: "pending" as const, disclosure: "pending" as const };
  assert.ok(validCreatorDraft(proposal));
  assert.deepEqual(issues(proposal, "proposal"), []);
  assert.equal(publishable(proposal), false, "studio clearance is still required");
  const media = [{ id: "sin-identity", audience: "public", alt: "Art", credit: "Studio", transcript: "" }];
  for (const patch of [
    { rights: "owned" },
    { disclosure: "cleared" },
    { canon: "CANON" },
    { featured: true },
    { media },
    { seoTitle: "Search" },
    { relatedContent: ["another-story"] },
    { property: "lifa", destinations: ["community"] },
  ])
    assert.ok(!validCreatorDraft({ ...proposal, ...patch }), JSON.stringify(patch));
  assert.deepEqual(issues({ ...proposal, provenance: " " }, "proposal"), ["Describe your sources and permissions."]);
});
test("suggested addresses are valid or empty", () => {
  for (const [title, slug] of [
    ["Building the Halcyon", "building-the-halcyon"],
    ["  Café & the Pilot’s Log! ", "cafe-the-pilots-log"],
    ["星", ""],
    ["a".repeat(79) + " b", "a".repeat(79)],
  ])
    assert.equal(suggestSlug(title), slug);
});

test("published dates follow the studio's day in winter and summer", () => {
  // 9:55 PM on December 23 in Austin is already December 24 in UTC.
  assert.equal(publishedDay("2026-12-24T03:55:00Z"), "December 23, 2026");
  assert.equal(publishedDay("2026-12-24T06:01:00Z"), "December 24, 2026");
  assert.equal(publishedDay("2026-07-02T04:59:00Z"), "July 1, 2026");
});
