import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { normalizeThemeMode, resolveTheme } from "../client/theme.js";
import { loadConfig } from "../src/config.js";
import { siteFiles } from "../src/build.js";

test("normalizeThemeMode and resolveTheme handle system, light, dark, and invalid inputs", () => {
  assert.equal(normalizeThemeMode("light"), "light");
  assert.equal(normalizeThemeMode("dark"), "dark");
  assert.equal(normalizeThemeMode("system"), "system");
  assert.equal(normalizeThemeMode("auto"), "system");
  assert.equal(normalizeThemeMode(null), "system");
  assert.equal(normalizeThemeMode(undefined), "system");

  assert.equal(resolveTheme("system", false), "light");
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("invalid", true), "dark");
});

test("built site includes theme switcher, FOUC init script, /theme.js, and dark accent tokens", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "doxen-theme-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "guide"));
  await writeFile(
    path.join(root, "docs.config.ts"),
    `export default { title: '테마 테스트', color: '#eab308', tabs: [{ title: '안내', slug: 'guide', dir: './guide' }] };`,
  );
  await writeFile(path.join(root, "guide", "index.md"), "# 시작하기\n\n본문");

  const files = await siteFiles(await loadConfig(root), false);
  assert.ok(files.has("/theme.js"));

  const html = files.get("/index.html").toString();
  assert.match(html, /<meta name="color-scheme" content="light dark"\s*\/>/);
  assert.match(html, /localStorage\.getItem\("doxen:theme"\)/);
  assert.match(html, /id="theme-switcher"/);
  assert.match(html, /data-theme-mode="system"/);
  assert.match(html, /data-theme-mode="light"/);
  assert.match(html, /data-theme-mode="dark"/);
  assert.match(html, /:root\[data-theme="dark"\]\{/);
});
