import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getPrimaryNavigationIdentity, isPrimaryNavigationActive, MASTER_CONTROL_PATH } from "./site-navigation.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Master Control sits under My Home", () => {
  assert.equal(isPrimaryNavigationActive(MASTER_CONTROL_PATH, "/"), true);
  assert.equal(isPrimaryNavigationActive("/internal/account-administration", "/"), false);
  assert.deepEqual(getPrimaryNavigationIdentity(MASTER_CONTROL_PATH), { label: "My Home", tone: "blue" });
});

test("only a verified active operator is given the Master Control address", () => {
  const access = source("./master-control-access.ts");
  assert.match(access, /^import "server-only";/);
  assert.match(access, /if \(!editorialEnabled\(\)\) return null;/);
  assert.match(access, /operator\?\.status === "active" && operator\.capabilities\.includes\("account:inspect"\)/);
  assert.match(access, /catch \{\s*return null;/);
  for (const page of ["../app/page.tsx", "../app/creator-tools/master-control/page.tsx"])
    assert.match(source(page), /await masterControlHref\(\)/);
});

test("the operator address keeps public clients out of its header", () => {
  const header = source("../components/OperatorSiteHeader.tsx");
  assert.doesNotMatch(header, /@\/lib\/analytics|AnalyticsLink|fetch\(|PlayerProvider|next\/link/);
  assert.match(source("../app/internal/account-administration/master-control/page.tsx"),
    /validOperatorCsrfToken\(token\)\)\s*notFound\(\);[\s\S]*<OperatorSiteHeader/);
});

test("arriving from the reader site keeps the strict operator cookies and open tabs", () => {
  const middleware = source("../middleware.ts");
  assert.match(middleware, /!existingCsrfToken &&\s*request\.headers\.get\("sec-fetch-site"\) === "cross-site"/);
  assert.equal(source("./account-administration-operator-origin.ts").match(/sameSite: "strict"/g)?.length, 2);
});

test("Master Control pages use the shared third navigation row, on desktop and phones", () => {
  const navigation = source("../components/MyHomeNavigation.tsx");
  for (const name of ["entertainment-navigation__item-drawer", "entertainment-navigation__item-options", "arcade-filter-menu"])
    assert.ok(navigation.includes(`className="${name}"`), name);
  const workspace = source("../app/internal/account-administration/master-control/Workspace.tsx");
  assert.match(workspace, /className="button secondary"/);
  assert.match(workspace, /className="section-title"/);
  assert.doesNotMatch(source("../app/internal/account-administration/master-control/workspace.module.css"), /\.bar\b|\.primary\b|\.button\b/);
});
