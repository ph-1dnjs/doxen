import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { extractFigmaSource, parseFigmaUrl } from "../src/figma.js";

test("parseFigmaUrl accepts valid Figma share and embed URLs", () => {
  const design = parseFigmaUrl(
    "https://www.figma.com/design/abc123XYZ/Policy-App?node-id=12-34&t=xyz",
  );
  assert.deepEqual(design, {
    kind: "design",
    url: "https://www.figma.com/design/abc123XYZ/Policy-App?node-id=12-34&t=xyz",
    embedUrl:
      "https://embed.figma.com/design/abc123XYZ/Policy-App?node-id=12-34&t=xyz&embed-host=doxen",
    nodeId: "12-34",
  });

  const legacyFile = parseFigmaUrl(
    "https://figma.com/file/abc123XYZ/Old-Link?node-id=1%3A2",
  );
  assert.equal(legacyFile.kind, "design");
  assert.equal(
    legacyFile.embedUrl,
    "https://embed.figma.com/design/abc123XYZ/Old-Link?node-id=1%3A2&embed-host=doxen",
  );
  assert.equal(
    legacyFile.url,
    "https://www.figma.com/file/abc123XYZ/Old-Link?node-id=1%3A2",
  );
  assert.equal(legacyFile.nodeId, "1:2");

  const fromEmbed = parseFigmaUrl(
    "https://embed.figma.com/proto/abc123XYZ/Flow?node-id=5-6&embed-host=share",
  );
  assert.equal(fromEmbed.kind, "proto");
  assert.equal(
    fromEmbed.url,
    "https://www.figma.com/proto/abc123XYZ/Flow?node-id=5-6",
  );
  assert.equal(
    fromEmbed.embedUrl,
    "https://embed.figma.com/proto/abc123XYZ/Flow?node-id=5-6&embed-host=doxen",
  );

  const board = parseFigmaUrl("https://www.figma.com/board/boardKey/Flowchart");
  assert.equal(board.kind, "board");
  assert.equal(board.nodeId, undefined);
});

test("parseFigmaUrl rejects non-Figma, non-HTTPS, credentialed, or invalid paths", () => {
  for (const bad of [
    "",
    "not-a-url",
    "http://www.figma.com/design/abc123/App",
    "javascript:alert(1)",
    "https://evil.example/design/abc123/App",
    "https://figma.com.evil.example/design/abc123/App",
    "https://user:pass@www.figma.com/design/abc123/App",
    "https://www.figma.com/",
    "https://www.figma.com/community/file/12345",
  ]) {
    assert.equal(parseFigmaUrl(bad), null, `expected null for ${bad}`);
  }
});

test("extractFigmaSource supports bare URLs, Markdown links, and iframe snippets", () => {
  assert.deepEqual(
    extractFigmaSource("https://www.figma.com/design/abc123/App?node-id=1-2"),
    {
      url: "https://www.figma.com/design/abc123/App?node-id=1-2",
      linkLabel: "",
    },
  );
  assert.deepEqual(
    extractFigmaSource(
      "[로그인 화면](https://www.figma.com/design/abc123/App?node-id=1-2)",
    ),
    {
      url: "https://www.figma.com/design/abc123/App?node-id=1-2",
      linkLabel: "로그인 화면",
    },
  );
  assert.deepEqual(
    extractFigmaSource(
      '<iframe width="800" height="450" src="https://embed.figma.com/design/abc123/App?node-id=1-2&embed-host=share"></iframe>',
    ),
    {
      url: "https://embed.figma.com/design/abc123/App?node-id=1-2&embed-host=share",
      linkLabel: "",
    },
  );
});

test("collectSite parses :::figma containers, builds safe refs, and rejects invalid URLs", async (t) => {
  let loadConfig, collectSite, siteFiles;
  try {
    ({ loadConfig } = await import("../src/config.js"));
    ({ collectSite } = await import("../src/content.js"));
    ({ siteFiles } = await import("../src/build.js"));
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND") {
      t.skip("node_modules not installed");
      return;
    }
    throw error;
  }

  const root = await mkdtemp(path.join(tmpdir(), "doxen-figma-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "policy"));
  await writeFile(
    path.join(root, "docs.config.ts"),
    `export default { title: '정책서', tabs: [{ title: '정책', slug: 'policy', dir: './policy' }] };`,
  );
  await writeFile(
    path.join(root, "policy", "login.md"),
    [
      "# 로그인 정책",
      "",
      "## 1. 기본 로그인",
      "",
      ":::figma 로그인 기본 화면",
      "https://www.figma.com/design/abc123XYZ/Login?node-id=10-20",
      ":::",
      "",
      "이메일과 비밀번호로 로그인합니다.",
      "",
      "## 2. 비밀번호 재설정",
      "",
      ":::figma",
      "[비밀번호 재설정 모달](https://www.figma.com/proto/abc123XYZ/Login?node-id=30-40)",
      ":::",
      "",
      "## 3. 단일 줄 문법",
      "",
      ":::figma https://www.figma.com/board/board999/Flow",
      ":::",
    ].join("\n"),
  );
  await writeFile(
    path.join(root, "policy", "plain.md"),
    "# 일반 문서\n\n피그마 없음",
  );

  const config = await loadConfig(root);
  const { data } = await collectSite(config);
  const loginDoc = data.documents.find((doc) => doc.id === "policy/login");
  const plainDoc = data.documents.find((doc) => doc.id === "policy/plain");

  assert.equal(plainDoc.figma, undefined);
  assert.equal(loginDoc.figma.length, 3);
  assert.equal(loginDoc.figma[0].title, "로그인 기본 화면");
  assert.equal(loginDoc.figma[0].anchor, "1-기본-로그인");
  assert.equal(
    loginDoc.figma[0].embedUrl,
    "https://embed.figma.com/design/abc123XYZ/Login?node-id=10-20&embed-host=doxen",
  );
  assert.equal(loginDoc.figma[1].title, "비밀번호 재설정 모달");
  assert.equal(loginDoc.figma[1].kind, "proto");
  assert.equal(loginDoc.figma[2].title, "3. 단일 줄 문법");
  assert.equal(loginDoc.figma[2].kind, "board");

  assert.match(loginDoc.html, /class="figma-ref" data-figma-index="0"/);
  assert.match(loginDoc.html, /data-figma-select="1"/);
  assert.doesNotMatch(loginDoc.html, /<iframe/i);
  assert.doesNotMatch(loginDoc.html, /embed\.figma\.com/);

  const files = await siteFiles(config, true);
  assert.ok(files.has("/figma.js"));

  await writeFile(
    path.join(root, "policy", "invalid.md"),
    "# 잘못된 문서\n\n:::figma 오류\nhttps://evil.example/design/abc/Test\n:::\n",
  );
  await assert.rejects(
    () => collectSite(config),
    /올바른 Figma 링크가 아닙니다/,
  );
});
