import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { shouldShowBackToTop } from "../client/back-to-top.js";
import { loadConfig } from "../src/config.js";
import { siteFiles } from "../src/build.js";

test("shouldShowBackToTop activates past threshold", () => {
  assert.equal(shouldShowBackToTop(0), false);
  assert.equal(shouldShowBackToTop(319), false);
  assert.equal(shouldShowBackToTop(320), true);
  assert.equal(shouldShowBackToTop(900), true);
});

test("siteFiles bundles /back-to-top.js", async () => {
  const config = await loadConfig(path.resolve("examples"));
  const files = await siteFiles(config);
  assert.equal(files.has("/back-to-top.js"), true);
});
