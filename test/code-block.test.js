import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { extractCodeLanguage, isDiagramCodeBlock } from "../client/code-block.js";
import { loadConfig } from "../src/config.js";
import { siteFiles } from "../src/build.js";

test("extractCodeLanguage normalizes common language classes and ignores plain/mermaid", () => {
  assert.equal(extractCodeLanguage("language-ts"), "TypeScript");
  assert.equal(extractCodeLanguage("language-javascript"), "JavaScript");
  assert.equal(extractCodeLanguage("language-bash"), "Bash");
  assert.equal(extractCodeLanguage("language-json"), "JSON");
  assert.equal(extractCodeLanguage("language-rust"), "Rust");
  assert.equal(extractCodeLanguage("language-graphql"), "GRAPHQL");
  assert.equal(extractCodeLanguage("language-mermaid"), "");
  assert.equal(extractCodeLanguage("language-text"), "");
  assert.equal(extractCodeLanguage(""), "");
});

test("isDiagramCodeBlock detects mermaid fenced blocks and raw sequence diagrams", () => {
  assert.equal(isDiagramCodeBlock({ className: "language-mermaid", textContent: "graph TD\nA-->B" }), true);
  assert.equal(isDiagramCodeBlock({ className: "", textContent: "  sequenceDiagram\nA->>B: Hi" }), true);
  assert.equal(isDiagramCodeBlock({ className: "language-js", textContent: "const a = 1;" }), false);
  assert.equal(isDiagramCodeBlock({ className: "", textContent: "plain code" }), false);
});

test("siteFiles bundles /code-block.js", async () => {
  const config = await loadConfig(path.resolve("examples"));
  const files = await siteFiles(config);
  assert.equal(files.has("/code-block.js"), true);
});
