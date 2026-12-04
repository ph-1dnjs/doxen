import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { highlightCode, normalizeLanguage } from "../src/highlight.js";
import { collectSite } from "../src/content.js";

test("normalizeLanguage resolves aliases and skips mermaid/plaintext", () => {
  assert.equal(normalizeLanguage("ts"), "ts");
  assert.equal(normalizeLanguage("JavaScript"), "js");
  assert.equal(normalizeLanguage("bash"), "bash");
  assert.equal(normalizeLanguage("mermaid"), "");
  assert.equal(normalizeLanguage("plaintext"), "");
  assert.equal(normalizeLanguage("unknownlang"), "");
});

test("highlightCode emits safe escaped hl-* spans across languages", () => {
  const js = highlightCode('const msg = "<script>"; // note', "ts");
  assert.match(js, /<span class="hl-kw">const<\/span>/);
  assert.match(js, /<span class="hl-str">&quot;&lt;script&gt;&quot;<\/span>/);
  assert.match(js, /<span class="hl-com">\/\/ note<\/span>/);

  const json = highlightCode('{"enabled": true, "count": 3}', "json");
  assert.match(json, /<span class="hl-prop">&quot;enabled&quot;<\/span>/);
  assert.match(json, /<span class="hl-kw">true<\/span>/);
  assert.match(json, /<span class="hl-num">3<\/span>/);

  const bash = highlightCode("npx doxen build --config ./docs.config.ts", "bash");
  assert.match(bash, /<span class="hl-fn">npx<\/span>/);
  assert.match(bash, /<span class="hl-attr">--config<\/span>/);

  assert.equal(highlightCode("graph TD\nA-->B", "mermaid"), "");
});

test("collectSite preserves syntax highlight spans while leaving mermaid untouched", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "doxen-hl-"));
  try {
    await writeFile(
      path.join(root, "doc.md"),
      "# 코드\n\n```ts\nconst answer = 42;\n```\n\n```mermaid\ngraph TD\nA-->B\n```\n",
    );
    const { data } = await collectSite({
      title: "Test",
      description: "",
      root,
      icon: { background: "#fff", color: "#000", border: "#ddd" },
      tabs: [{ title: "가이드", slug: "guide", dir: root }],
    });
    const html = data.documents[0].html;
    assert.match(html, /<span class="hl-kw">const<\/span>/);
    assert.match(html, /<span class="hl-num">42<\/span>/);
    assert.match(html, /<code class="language-mermaid">graph TD\nA--&gt;B\n<\/code>/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
