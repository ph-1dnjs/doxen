import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildVectorIndex } from "../src/vector-index.js";

test("shared index reuses unchanged chunks and embeds only new content", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "doxen-vectors-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const chunks = ["a", "b"].map((id) => ({ id, title: id, heading: "", text: id }));
  const calls = [];
  const factory = async () => async (text) => { calls.push(text); return Array(384).fill(calls.length / 10); };
  const first = await buildVectorIndex(chunks, "v1", root, factory);
  assert.equal(calls.length, 2);
  const dir = path.join(root, ".docs-dist", "__doxen-chunks");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "vectors.json"), JSON.stringify(first.manifest));
  await writeFile(path.join(dir, "vectors.bin"), first.bytes);
  const second = await buildVectorIndex([chunks[1], { ...chunks[0], id: "c" }], "v2", root, factory);
  assert.equal(calls.length, 3);
  assert.deepEqual(second.manifest.ids, ["b", "c"]);
  assert.equal(second.bytes.readFloatLE(0), first.bytes.readFloatLE(384 * 4));
});
