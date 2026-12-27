import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { creatorStudioEnabled } from "./creator-studio.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Creator Studio stays off in production unless it is switched on exactly", () => {
  for (const value of [undefined, "", "false", "TRUE", "1", " true"])
    assert.equal(creatorStudioEnabled({ NODE_ENV: "production", CREATOR_STUDIO_ENABLED: value }), false);
  assert.equal(creatorStudioEnabled({ NODE_ENV: "production", CREATOR_STUDIO_ENABLED: "true" }), true);
  assert.equal(creatorStudioEnabled({ NODE_ENV: "development" }), true);
});

test("the page, its links and the API all use the switch", () => {
  assert.match(source("./editorial-server.ts"), /if \(!creatorStudioEnabled\(\)\) return "off"/);
  assert.match(source("./editorial-server.ts"), /return \(await creatorStudioAccess\(\)\) === "granted"/);
  assert.match(source("./creator-request.ts"), /if \(!creatorStudioEnabled\(\)\) return reply\(\{ error: "Not found\." \}, 404\);/);
  for (const route of ["editorial", "library", "library/upload"])
    assert.match(source(`../app/api/creator/${route}/route.ts`), /const creator = await creatorRequest\(request\);\s+if \(creator instanceof Response\) return creator;/);
  const page = source("../app/creator-tools/master-control/page.tsx");
  assert.match(page, /await creatorStudioAccess\(\)/);
  assert.match(page, /access === "granted" \? \(\s*<CreatorWorkspace masterControl=\{masterControl\} library=\{creatorLibraryEnabled\(\)\} \/>\s*\) : \(\s*<>[\s\S]*<CreatorAccessNotice/);
});
