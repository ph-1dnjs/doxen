import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { buildHeadingUrl } from "../client/heading-anchor.js";
import { loadConfig } from "../src/config.js";
import { siteFiles } from "../src/build.js";

test("buildHeadingUrl encodes document id and Korean heading anchor cleanly", () => {
  const url = buildHeadingUrl(
    { origin: "https://docs.example.com", pathname: "/app/" },
    "guide/01-introduction",
    "빠른-시작",
  );
  assert.equal(
    url,
    "https://docs.example.com/app/#/guide%2F01-introduction/%EB%B9%A0%EB%A5%B8-%EC%8B%9C%EC%9E%91",
  );
});

test("siteFiles bundles /heading-anchor.js", async () => {
  const config = await loadConfig(path.resolve("examples"));
  const files = await siteFiles(config);
  assert.equal(files.has("/heading-anchor.js"), true);
});
