import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { copyMarkdownSource, clearMarkdownCache } from "../client/copy-markdown.js";
import { loadConfig } from "../src/config.js";
import { siteFiles } from "../src/build.js";

test("copyMarkdownSource fetches once, caches result, and writes raw markdown", async () => {
  clearMarkdownCache();
  let fetchCalls = 0;
  const copied = [];
  const fetchImpl = async () => {
    fetchCalls += 1;
    return { ok: true, status: 200, text: async () => "# 제목\n\n본문입니다." };
  };
  const writeText = async (text) => {
    copied.push(text);
  };

  await copyMarkdownSource("./assets/sample.md", { fetchImpl, writeText });
  await copyMarkdownSource("./assets/sample.md", { fetchImpl, writeText });

  assert.equal(fetchCalls, 1);
  assert.deepEqual(copied, ["# 제목\n\n본문입니다.", "# 제목\n\n본문입니다."]);
});

test("siteFiles bundles /copy-markdown.js", async () => {
  const config = await loadConfig(path.resolve("examples"));
  const files = await siteFiles(config);
  assert.equal(files.has("/copy-markdown.js"), true);
});
