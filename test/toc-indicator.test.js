import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildTocPath,
  computeActiveIndices,
  computeActiveClipRange,
} from "../client/toc-indicator.js";
import { loadConfig } from "../src/config.js";
import { siteFiles } from "../src/build.js";

test("buildTocPath generates stepped diagonal SVG path with monotonic Y coordinates", () => {
  assert.deepEqual(buildTocPath([]), { d: "", width: 0, height: 0 });

  const { d, width, height } = buildTocPath([
    { depth: 0, top: 0, bottom: 32 }, // Anatomy (H2)
    { depth: 0, top: 32, bottom: 64 }, // Properties (H2)
    { depth: 1, top: 64, bottom: 96 }, // Open (H3)
    { depth: 1, top: 96, bottom: 128 }, // Size (H3)
    { depth: 0, top: 128, bottom: 160 }, // Guidelines (H2)
  ]);

  assert.equal(width, 10); // BASE_X(1) + INDENT(8) + 1
  assert.equal(height, 160);
  // 45° bends centred on the item boundaries (y=64, y=128), line spans the full height
  assert.equal(d, "M 1 0 L 1 60 L 9 68 L 9 124 L 1 132 L 1 160");

  const ys = [...d.matchAll(/[ML]\s+\d+(?:\.\d+)?\s+(\d+(?:\.\d+)?)/g)].map(
    (m) => Number(m[1]),
  );
  for (let i = 1; i < ys.length; i++) {
    assert.ok(ys[i] >= ys[i - 1], `Y moved backward at index ${i}: ${ys}`);
  }
});

test("computeActiveIndices highlights every heading on screen, else the last one passed", () => {
  const view = { viewTop: 112, viewBottom: 800 };

  // Passed headings drop out while others are on screen
  assert.deepEqual(computeActiveIndices([-200, 100, 240, 620, 900], view), [2, 3]);

  // Inside a tall section with no heading on screen
  assert.deepEqual(computeActiveIndices([-400, -50, 950], view), [1]);

  // Before the first heading
  assert.deepEqual(computeActiveIndices([900, 1200], view), []);
});

test("computeActiveClipRange stops before adjacent multi-level diagonal bends", () => {
  const items = [
    { depth: 0, top: 0, bottom: 32 },
    { depth: 3, top: 32, bottom: 64 }, // 3-level jump in (half=12) and 2-level jump out (half=8)
    { depth: 1, top: 64, bottom: 96 },
  ];
  assert.deepEqual(computeActiveClipRange(items, 1, 1, 96), { top: 44, bottom: 56 });
  // First and last items span flush to their outer edges
  assert.deepEqual(computeActiveClipRange(items, 0, 0, 96), { top: 0, bottom: 20 });
  assert.deepEqual(computeActiveClipRange(items, 2, 2, 96), { top: 72, bottom: 96 });
});

test("siteFiles bundles /toc-indicator.js", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "doxen-toc-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "guide"));
  await writeFile(
    path.join(root, "docs.config.ts"),
    `export default { title: '목차 테스트', tabs: [{ title: '안내', slug: 'guide', dir: './guide' }] };`,
  );
  await writeFile(
    path.join(root, "guide", "index.md"),
    "# 제목\n\n## Properties\n\n### Open\n\n내용",
  );
  const files = await siteFiles(await loadConfig(root), false);
  assert.ok(files.has("/toc-indicator.js"));
});
