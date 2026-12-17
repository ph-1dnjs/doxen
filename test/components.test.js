import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { collectSite } from "../src/content.js";

test("collectSite renders :::cards and :::tabs containers safely and excludes tab headings from toc", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "doxen-components-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const guideDir = path.join(root, "guide");
  await mkdir(guideDir, { recursive: true });

  await writeFile(path.join(guideDir, "target.md"), "# 대상 문서\n\n본문입니다.\n");
  await writeFile(
    path.join(guideDir, "index.md"),
    [
      "# 프로젝트 홈",
      "",
      "## 바로가기",
      "",
      ":::cards 3",
      "- [대상 문서](./target.md) — 내부 상대 링크 카드",
      "- [외부 링크](https://example.com) — 새 탭으로 열리는 카드",
      "- **Frontend** — React, TypeScript, Node.js",
      ":::",
      "",
      "## 환경별 서버",
      "",
      "::::tabs",
      "### 운영 (Prod)",
      "",
      "| 서비스 | URL |",
      "| --- | --- |",
      "| 플랫폼 | https://example.com |",
      "",
      "### 개발 (Dev)",
      "",
      ":::cards",
      "- [개발 서버](https://dev.example.com) — 개발 환경",
      ":::",
      "::::",
      "",
    ].join("\n"),
  );

  const { data } = await collectSite({
    root,
    title: "Test",
    description: "",
    tabs: [{ slug: "guide", title: "가이드", dir: guideDir }],
  });

  const doc = data.documents.find((item) => item.id === "guide/index");
  assert.ok(doc);

  // :::cards 검증
  assert.match(doc.html, /<div class="doc-cards" data-cols="3">/);
  assert.match(doc.html, /href="#\/guide%2Ftarget"/);
  assert.match(doc.html, /<span class="doc-card-arrow" aria-hidden="true">→<\/span>/);
  assert.match(doc.html, /href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer"/);
  assert.match(doc.html, /<span class="doc-card-arrow" aria-hidden="true">↗<\/span>/);
  assert.match(doc.html, /<div class="doc-card is-static">.*Frontend.*React, TypeScript, Node\.js/);

  // :::tabs 검증
  assert.match(doc.html, /<div class="doc-tabs" data-doc-tabs>/);
  assert.match(doc.html, /role="tablist"/);
  assert.match(doc.html, /role="tab" class="doc-tab is-active"[^>]*aria-selected="true"[^>]*>운영 \(Prod\)<\/button>/);
  assert.match(doc.html, /role="tab" class="doc-tab"[^>]*aria-selected="false"[^>]*>개발 \(Dev\)<\/button>/);
  assert.match(doc.html, /<div class="doc-tab-panel is-active" role="tabpanel" id="doc-panel-0-0" aria-labelledby="doc-tab-0-0">/);
  assert.match(doc.html, /<div class="doc-tab-panel" role="tabpanel" id="doc-panel-0-1" aria-labelledby="doc-tab-0-1">/);
  // 탭 내부에 중첩된 :::cards 도 정상 변환
  assert.match(doc.html, /href="https:\/\/dev\.example\.com"/);
  assert.doesNotMatch(doc.html, /<p>:::<\/p>/);

  // 탭 구분 제목(운영/개발)은 우측 목차(toc)에 포함되지 않아야 함
  assert.deepEqual(
    doc.toc.map((heading) => heading.title),
    ["프로젝트 홈", "바로가기", "환경별 서버"],
  );
});
