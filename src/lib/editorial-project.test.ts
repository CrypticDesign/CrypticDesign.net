import assert from "node:assert/strict";
import test from "node:test";
import { editorialProjectAllowed } from "./editorial-project.ts";

const one = "abcdefghijklmnopqrst";
const other = "tsrqponmlkjihgfedcba";

test("the studio tools use a local database or the one named online project", () => {
  assert.ok(editorialProjectAllowed("http://127.0.0.1:54321", undefined));
  assert.ok(editorialProjectAllowed(`https://${one}.supabase.co`, one));
  for (const [address, named] of [
    [undefined, one], [`https://${one}.supabase.co`, undefined], [`https://${one}.supabase.co`, ""], [`https://${other}.supabase.co`, one],
    [`http://${one}.supabase.co`, one], [`https://${one}.supabase.co.example.com`, one], [`https://${one}.supabase.co:8443`, one],
    ["https://example.com", "example.com"], ["https://localhost", "localhost"],
  ])
    assert.equal(editorialProjectAllowed(address, named), false, `${address} ${named}`);
});
