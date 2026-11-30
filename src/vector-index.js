import { readFile } from "node:fs/promises";
import path from "node:path";

export const vectorModel = "Xenova/multilingual-e5-small:q8";
const dimensions = 384;

// Reuse the previous published index by content ID; a failed build leaves it intact.
export async function buildVectorIndex(chunks, version, root, createEmbedder) {
  const cached = new Map();
  try {
    const dir = path.join(root, ".docs-dist", "__doxen-chunks");
    const manifest = JSON.parse(await readFile(path.join(dir, "vectors.json"), "utf8"));
    const bytes = await readFile(path.join(dir, "vectors.bin"));
    if (manifest.model === vectorModel && Array.isArray(manifest.ids) && bytes.length === manifest.ids.length * dimensions * 4) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      manifest.ids.forEach((id, i) => cached.set(id, Array.from({ length: dimensions }, (_, j) => view.getFloat32((i * dimensions + j) * 4, true))));
    }
  } catch { /* No previous index is available. */ }
  let embed;
  const bytes = Buffer.alloc(chunks.length * dimensions * 4);
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    let vector = cached.get(chunk.id);
    if (!vector) {
      embed ||= await createEmbedder();
      vector = await embed(`passage: ${chunk.title} ${chunk.heading} ${chunk.text}`);
    }
    if (vector.length !== dimensions || !vector.every(Number.isFinite)) throw new Error("문서 검색 인덱스 벡터가 올바르지 않습니다.");
    vector.forEach((value, j) => bytes.writeFloatLE(value, (i * dimensions + j) * 4));
    cached.set(chunk.id, vector);
    if ((i + 1) % 100 === 0 || i + 1 === chunks.length) console.log(`문서 검색 인덱스: ${i + 1}/${chunks.length}`);
  }
  return { manifest: { version, model: vectorModel, ids: chunks.map((chunk) => chunk.id) }, bytes };
}

export async function createVectorEmbedder() {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowLocalModels = false;
  const model = await pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" });
  return async (text) => Array.from((await model(text, { pooling: "mean", normalize: true })).data);
}
