import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { diffSequence, normalizeDiffText } from "../client/doc-diff.js";
import { collectDocumentHistory, parseGitLogEntries } from "../src/history.js";
import { loadConfig } from "../src/config.js";
import { siteFiles } from "../src/build.js";

const execFileAsync = promisify(execFile);

test("diffSequence pairs modified blocks and detects additions and removals", () => {
  assert.equal(normalizeDiffText("  hello   world \n"), "hello world");

  const ops = diffSequence(
    ["A", "B-old", "C", "D-removed"],
    ["A", "B-new", "C", "E-added", "F-added"],
  );
  assert.deepEqual(ops, [
    { type: "equal", baseIndex: 0, targetIndex: 0 },
    { type: "modify", baseIndex: 1, targetIndex: 1 },
    { type: "equal", baseIndex: 2, targetIndex: 2 },
    { type: "modify", baseIndex: 3, targetIndex: 3 },
    { type: "add", targetIndex: 4 },
  ]);
});

test("parseGitLogEntries extracts commit metadata and paths", () => {
  const sample = [
    "\x1eabcdef1234567890\x1f2026-12-08T09:00:00+09:00\x1f테일러\x1f셀프 선택 정책 추가",
    "docs/guide.md",
    "\x1e1234567890abcdef\x1f2026-12-01T09:00:00+09:00\x1f카야\x1f초안 작성",
    "docs/guide.md",
  ].join("\n");

  const parsed = parseGitLogEntries(sample);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].shortHash, "abcdef1");
  assert.equal(parsed[0].author, "테일러");
  assert.equal(parsed[0].message, "셀프 선택 정책 추가");
  assert.equal(parsed[0].repoPath, "docs/guide.md");
});

test("collectDocumentHistory extracts distinct Git revisions and skips duplicate content", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "doxen-history-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const runGit = (args) =>
    execFileAsync("git", args, {
      cwd: root,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "테일러",
        GIT_AUTHOR_EMAIL: "taylor@example.com",
        GIT_COMMITTER_NAME: "테일러",
        GIT_COMMITTER_EMAIL: "taylor@example.com",
      },
    });

  await runGit(["init"]);
  await mkdir(path.join(root, "guide"), { recursive: true });
  const file = path.join(root, "guide/spec.md");

  await writeFile(file, "# 원격진단\n\n셀프 승인 불가\n");
  await runGit(["add", "."]);
  await runGit(["commit", "-m", "초안 작성"]);

  // 공백만 다른 중복 커밋 (스킵되어야 함)
  await writeFile(file, "# 원격진단\n\n셀프 승인 불가\n\n");
  await runGit(["add", "."]);
  await runGit(["commit", "-m", "공백 정리"]);

  await writeFile(file, "# 원격진단\n\n셀프 선택 허용\n");
  await runGit(["add", "."]);
  await runGit(["commit", "-m", "셀프 선택 정책 반영"]);

  const history = await collectDocumentHistory(file, {
    root,
    repository: "https://github.com/example/repo",
    renderHtml: (src) => `<p>${src.trim()}</p>`,
  });

  assert.ok(history);
  assert.equal(history.versions.length, 2);
  assert.equal(history.versions[0].version, "v2");
  assert.equal(history.versions[0].message, "셀프 선택 정책 반영");
  assert.match(history.versions[0].html, /셀프 선택 허용/);
  assert.equal(history.versions[1].version, "v1");
  assert.match(history.versions[1].html, /셀프 승인 불가/);
  assert.equal(history.historyUrl, "https://github.com/example/repo/commits/HEAD/guide/spec.md");
});

test("siteFiles bundles /doc-diff.js", async () => {
  const config = await loadConfig(path.resolve("examples"));
  const files = await siteFiles(config);
  assert.equal(files.has("/doc-diff.js"), true);
});
