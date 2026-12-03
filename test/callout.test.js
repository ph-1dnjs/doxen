import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseCalloutMarker } from "../src/callout.js";
import { collectSite } from "../src/content.js";

test("parseCalloutMarker parses default Korean labels and custom titles", () => {
  assert.deepEqual(parseCalloutMarker("[!NOTE]"), { type: "note", title: "참고" });
  assert.deepEqual(parseCalloutMarker("[!tip] 빠른 팁"), { type: "tip", title: "빠른 팁" });
  assert.deepEqual(parseCalloutMarker("[!WARNING]"), { type: "warning", title: "주의" });
  assert.deepEqual(parseCalloutMarker("[!CAUTION]"), { type: "caution", title: "위험" });
  assert.deepEqual(parseCalloutMarker("[!IMPORTANT]"), { type: "important", title: "중요" });
  assert.equal(parseCalloutMarker("일반 인용문"), null);
});

test("collectSite renders GitHub alerts as callout asides and leaves regular blockquotes alone", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "doxen-callout-"));
  try {
    await writeFile(
      path.join(root, "doc.md"),
      [
        "# 콜아웃",
        "",
        "> [!TIP] 빠른 팁",
        "> **굵은 텍스트**와 함께 표시됩니다.",
        "",
        "> [!WARNING]",
        ">",
        "> 두 번째 문단으로 분리된 경고입니다.",
        "",
        "> 일반 인용문입니다.",
      ].join("\n"),
    );
    const { data } = await collectSite({
      title: "Test",
      description: "",
      root,
      icon: { background: "#fff", color: "#000", border: "#ddd" },
      tabs: [{ title: "가이드", slug: "guide", dir: root }],
    });
    const html = data.documents[0].html;
    assert.match(html, /<aside class="callout callout-tip" data-callout="tip"><span class="callout-icon" aria-hidden="true"><\/span><div class="callout-content">/);
    assert.match(html, /<p class="callout-title">빠른 팁<\/p>/);
    assert.match(html, /<strong>굵은 텍스트<\/strong>/);
    assert.match(html, /<aside class="callout callout-warning" data-callout="warning">/);
    assert.match(html, /두 번째 문단으로 분리된 경고입니다\./);
    assert.match(html, /<blockquote>\s*<p>일반 인용문입니다\.<\/p>\s*<\/blockquote>/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
