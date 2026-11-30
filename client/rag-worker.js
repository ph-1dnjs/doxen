import { pipeline, env } from "@huggingface/transformers";
import { CreateMLCEngine } from "@mlc-ai/web-llm";
import { chunksForSite, identifyChunks, indexVersion, rankChunks, prepareSearch, prepareVectorIndex, selectCandidates, expandContext, answerSystemPrompt, verifyAnswer, verificationPrompt, verifyWithinBudget, parseVerification, formatContext, fitContext, byteTokenBound, failureMessages } from "./rag.js";

// Models run in this worker; embeddings are cached by model and content.
env.allowLocalModels = false;
let snapshot, embedder, engine;
const vectorCache = new Map();
let cacheDatabase;
async function openCache() {
  if (cacheDatabase !== undefined) return cacheDatabase;
  cacheDatabase = await new Promise((resolve) => {
    try {
      const request = indexedDB.open(`doxen-embeddings-v2:${new URL(self.location.href).pathname.replace(/[^/]+$/, "")}`, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("vectors");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return cacheDatabase;
}
async function vectorKey(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`Xenova/multilingual-e5-small:q8:passage: ${text}`));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function cachedVector(key, vector) {
  try {
    const db = await openCache();
    if (!db) return;
    return await new Promise((resolve) => {
      const transaction = db.transaction("vectors", vector ? "readwrite" : "readonly");
      const request = vector ? transaction.objectStore("vectors").put(vector, key) : transaction.objectStore("vectors").get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
      transaction.onabort = () => resolve(undefined);
    });
  } catch { /* Cache is optional. */ }
}
async function pruneVectors(keys) {
  try {
    const db = await openCache();
    if (!db) return;
    await new Promise((resolve) => {
      const transaction = db.transaction("vectors", "readwrite");
      const store = transaction.objectStore("vectors");
      const request = store.openKeyCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (!keys.has(cursor.key)) { store.delete(cursor.key); vectorCache.delete(cursor.key); }
        cursor.continue();
      };
      transaction.oncomplete = transaction.onerror = transaction.onabort = () => resolve();
    });
  } catch { /* Cache is optional. */ }
}
const status = (message, details = {}) => postMessage({ type: "status", message, ...details });

async function embed(text) {
  if (!embedder) embedder = await pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" });
  const result = await embedder(text, { pooling: "mean", normalize: true });
  return Array.from(result.data);
}

async function publishedVectors(chunks, version) {
  const url = (name) => new URL(`./__doxen-chunks/${name}`, self.location.href);
  const [manifestResponse, vectorResponse] = await Promise.all([fetch(url("vectors.json")), fetch(url("vectors.bin"))]);
  if (!manifestResponse.ok || !vectorResponse.ok) throw new Error("index unavailable");
  const manifest = await manifestResponse.json(), buffer = await vectorResponse.arrayBuffer();
  if (manifest.version !== version || manifest.model !== "Xenova/multilingual-e5-small:q8" || !Array.isArray(manifest.ids) ||
      manifest.ids.length !== chunks.length || manifest.ids.some((id, i) => id !== chunks[i].id) || buffer.byteLength !== chunks.length * 384 * 4)
    throw new Error("index mismatch");
  const view = new DataView(buffer);
  const vectors = chunks.map((_, i) => Array.from({ length: 384 }, (_, j) => view.getFloat32((i * 384 + j) * 4, true)));
  if (vectors.some((vector) => vector.some((value) => !Number.isFinite(value)))) throw new Error("invalid index");
  return vectors;
}

// Everything one question needs, replaced as a whole: a question always runs
// against the chunks, vectors and version of a single snapshot.
async function buildSnapshot(site) {
  const started = performance.now();
  const remote = site.assistant?.provider === "workers-ai-free";
  let chunks = chunksForSite(site), version = "";
  if (remote) { chunks = await identifyChunks(chunks); version = await indexVersion(chunks); }
  const next = { site, remote, chunks, version, searchIndex: prepareSearch(chunks), vectors: undefined };
  if (!chunks.length) { status("인덱스 준비 완료: 검색할 문서가 없습니다."); return next; }
  if (remote) {
    try {
      status("공유 문서 인덱스를 불러오고 있습니다.", { phase: "preparing" });
      next.vectors = await publishedVectors(chunks, version);
      status(`인덱스 준비 완료: ${chunks.length}개 (공유 인덱스).`);
      log("index", { version, chunks: chunks.length, shared: true });
      return next;
    } catch (error) { log("shared_index_unavailable", { error: String(error?.message || error) }); }
  }
  let embedded = 0;
  try {
    status(`인덱스 준비 중: 0/${chunks.length}개 (0%). 준비가 끝나면 질문을 처리합니다.`, { phase: "preparing", done: 0, total: chunks.length });
    next.vectors = await prepareVectorIndex(chunks, {
      keyFor: vectorKey,
      read: async (key) => vectorCache.get(key) || await cachedVector(key),
      write: async (key, vector) => { vectorCache.set(key, vector); await cachedVector(key, vector); },
      embed: (text) => { embedded++; return embed(text); },
      prune: pruneVectors,
      progress: (done, total) => status(`인덱스 준비 중: ${done}/${total}개 (${Math.floor(done * 100 / total)}%). 준비가 끝나면 질문을 처리합니다.`, { phase: "preparing", done, total }),
    });
    status(`인덱스 준비 완료: ${chunks.length}/${chunks.length}개 (100%, ${((performance.now() - started) / 1000).toFixed(1)}초).`);
  } catch { embedder = undefined; next.vectors = undefined; status("의미 검색 인덱스를 준비하지 못해 키워드 검색을 사용합니다."); }
  log("index", { version, chunks: chunks.length, embedded, reused: next.vectors ? chunks.length - embedded : 0 });
  return next;
}

async function search(current, question) {
  const { chunks, vectors, searchIndex } = current;
  const trace = {};
  let queryVector, embeddingMs = 0, embeddingError = "";
  if (vectors) {
    const started = performance.now();
    try { queryVector = await embed(`query: ${question}`); }
    catch (error) { embeddingError = String(error?.message || error); }
    embeddingMs = performance.now() - started;
  }
  // Without a question embedding the keyword part of the search still works.
  const ranked = queryVector ? rankChunks(chunks, question, vectors, queryVector, 5, searchIndex, trace) : (() => {
    const candidates = selectCandidates(chunks, question);
    const result = rankChunks(candidates, question, null, null, 5, undefined, trace);
    for (const key of ["keyword", "vector", "ranked"]) trace[key] = trace[key].map((item) => ({ ...item, index: chunks.indexOf(candidates[item.index]) }));
    return result;
  })();
  const contextStarted = performance.now();
  const expanded = expandContext(chunks, ranked);
  return { ranked, expanded, trace, embeddingMs, embeddingError, semanticError: !queryVector, expandMs: performance.now() - contextStarted };
}

// Detailed stages for developers (browser console). Nothing here is uploaded.
const log = (stage, detail) => console.info("[doxen-assistant]", stage, detail);
const describe = (chunks, list) => list.map(({ index, score }) => ({ id: chunks[index].id?.slice(0, 12), score: Number(score.toFixed(4)), title: chunks[index].title, heading: chunks[index].heading, href: chunks[index].href }));

class StageError extends Error {
  constructor(stage, detail, message) { super(message || failureMessages[stage] || failureMessages.generation); this.stage = stage; this.detail = detail; }
}

async function askServer(current, question, sources, signal) {
  status("문서를 바탕으로 답변을 작성하고 있습니다.");
  let response;
  try {
    response = await fetch(new URL("./__doxen/assistant", self.location.href), {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({ question, version: current.version, sources: sources.map((source) => source.id) }),
    });
  } catch (error) { if (signal.aborted) throw error; throw new StageError("network"); }
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!response.ok) throw new StageError(failureMessages[data?.stage] ? data.stage : "generation", { status: response.status, ...data },
    data?.message || (text && text.length < 200 && !text.includes("<") ? text : undefined));
  if (typeof data?.answer !== "string" || !Array.isArray(data.evidence) || !data.evidence.length) throw new StageError("generation", { status: response.status, reason: "invalid_response" });
  // The number shown to readers must be the chunk the server verified.
  if (data.evidence.some(({ number, id, evidence: quotes }) => !sources[number - 1] || sources[number - 1].id !== id || !Array.isArray(quotes) || !quotes.length ||
      quotes.some((quote) => typeof quote !== "string" || !quote || !sources[number - 1].text.includes(quote)))) throw new StageError("mapping", { requestId: data.requestId });
  return { answer: data.answer, claims: data.claims, requestId: data.requestId, timings: data.timings,
    sources: data.evidence.map(({ number, evidence: quotes }) => ({ ...sources[number - 1], number, evidence: quotes })) };
}

async function askLocal(question, sources) {
  status("문서를 바탕으로 답변을 작성하고 있습니다.");
  const complete = async (messages, options) => {
    try { return (await engine.chat.completions.create({ messages, ...options })).choices[0]?.message?.content?.trim() || ""; }
    catch (error) { engine = undefined; throw new StageError("generation", { error: String(error?.message || error) }); }
  };
  const started = performance.now();
  const answer = await complete([
    { role: "system", content: answerSystemPrompt },
    { role: "user", content: `참고 자료:\n${formatContext(sources)}\n\n질문: ${question}` },
  ], { max_tokens: 768, temperature: 0.1 });
  const generationMs = performance.now() - started;
  const verificationStarted = performance.now();
  status("답변의 문서 근거를 확인하고 있습니다.");
  const checked = await verifyAnswer(answer, sources, async (claim, candidates) => {
    if (!engine) throw Object.assign(new StageError("generation", { reason: "engine_lost" }), { fatal: true });
    return verifyWithinBudget(claim, candidates,
      async (input) => (await engine.tokenize(`${verificationPrompt}\n${input}`)).length + 350 + 128 <= 4096,
      async (input) => parseVerification(await complete([{ role: "system", content: verificationPrompt }, { role: "user", content: input }], { max_tokens: 350, temperature: 0 })));
  });
  if (checked.stage !== "ok") throw new StageError(checked.stage, { claims: checked.claims });
  return { ...checked, timings: { generationMs, verificationMs: performance.now() - verificationStarted } };
}

async function answerQuestion(current, question, signal) {
  const started = performance.now();
  if (!current.chunks.length) throw new StageError("no_match", undefined, "검색할 문서가 없습니다.");
  const found = await search(current, question);
  log("search", { question, version: current.version, embedding: found.semanticError ? found.embeddingError || "index unavailable" : "ok", terms: found.trace.terms,
    keyword: describe(current.chunks, found.trace.keyword), vector: describe(current.chunks, found.trace.vector), ranked: describe(current.chunks, found.trace.ranked) });
  const fail = (error) => { error.semanticError = found.semanticError; return error; };
  try {
    if (!found.expanded.length) throw new StageError("no_match");
    if (!current.remote) {
      if (!navigator.gpu) throw new StageError("generation", { reason: "no_webgpu" }, "이 브라우저에서는 기기 내 답변을 생성할 수 없습니다.");
      if (!engine) {
        status("답변 모델을 준비하고 있습니다. 처음에는 모델 다운로드가 필요합니다.");
        try { engine = await CreateMLCEngine("Qwen2.5-0.5B-Instruct-q4f16_1-MLC", { initProgressCallback: (report) => status(report.text) }); }
        catch { throw new StageError("generation", { reason: "model_load" }, "답변 모델을 실행하지 못했습니다."); }
      }
    }
    const contextStarted = performance.now();
    const sources = await fitContext(found.expanded, question, current.remote ? byteTokenBound : async (text) => (await engine.tokenize(text)).length, current.remote ? 32768 : 4096);
    const contextMs = found.expandMs + performance.now() - contextStarted;
    log("context", { expanded: found.expanded.length, delivered: sources.map((source, i) => ({ number: i + 1, id: source.id?.slice(0, 12), title: source.title, heading: source.heading, href: source.href, text: source.text })),
      dropped: found.expanded.filter((source) => !sources.includes(source)).map((source) => source.href) });
    if (!sources.length) throw new StageError("context", { reason: "token_limit" });
    const searchMs = Math.round(performance.now() - started);
    signal.throwIfAborted();
    const result = current.remote ? await askServer(current, question, sources, signal) : await askLocal(question, sources);
    log("answer", { requestId: result.requestId, answer: result.answer, claims: result.claims, sources: result.sources.map(({ number, id, href, evidence }) => ({ number, id: id?.slice(0, 12), href, evidence })) });
    return { type: "result", sources: result.sources, semanticError: found.semanticError,
      answer: result.answer + (sources.length < found.expanded.length ? "\n일부 관련 문서는 입력 길이 제한으로 제외되어 추가 확인이 필요합니다." : ""),
      timings: { searchMs, keywordMs: found.trace.keywordMs, embeddingMs: found.embeddingMs, vectorMs: found.trace.vectorMs, rerankMs: found.trace.rerankMs, contextMs,
        generationMs: result.timings?.generationMs, verificationMs: result.timings?.verificationMs, totalMs: Math.round(performance.now() - started) } };
  } catch (error) { throw fail(error); }
}

// The server no longer has a chunk of our snapshot. Rebuild only if the published
// index really differs; unchanged chunks keep their cached vectors.
async function refreshSnapshot(current) {
  const response = await fetch(new URL("./site.json", self.location.href), { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new StageError("version", { status: response.status });
  const site = await response.json();
  const version = await indexVersion(await identifyChunks(chunksForSite(site)));
  log("version", { client: current.version, published: version });
  if (version === current.version) return null;
  status("문서가 변경되어 변경된 부분의 인덱스를 갱신하고 있습니다.");
  return buildSnapshot(site);
}

async function handleQuestion(question, signal) {
  try {
    const current = await snapshot;
    signal.throwIfAborted();
    status("답변을 준비하고 있습니다.", { phase: "answering" });
    let result;
    try { result = await answerQuestion(current, question, signal); }
    catch (error) {
      if (error.stage !== "version" || error.detail?.reason === "old_client") throw error;
      let next;
      try { next = await refreshSnapshot(current); }
      catch (cause) { throw new StageError("version", { ...error.detail, refresh: String(cause?.message || cause) }); }
      if (!next) throw new StageError("context", { ...error.detail, reason: "unchanged_index" });
      snapshot = Promise.resolve(next);
      status("답변을 준비하고 있습니다.", { phase: "answering" });
      result = await answerQuestion(next, question, signal);
      result.refreshed = true;
    }
    postMessage(result);
  } catch (error) {
    if (signal.aborted) return;
    const stage = error.stage || "search";
    log("failed", { stage, question, ...(error.stage ? error.detail : { error: String(error?.stack || error) }) });
    postMessage(error.stage ? { type: "result", sources: [], answer: error.message, stage, semanticError: error.semanticError }
      : { type: "error", message: "문서 검색에 실패했습니다. 다시 시도해 주세요." });
  }
}

let queue = Promise.resolve();
let questionController;
self.onmessage = ({ data }) => {
  if (data.type === "init") { snapshot = buildSnapshot(data.site); snapshot.catch(() => {}); }
  else if (data.type === "ask") { questionController = new AbortController(); const signal = questionController.signal; queue = queue.then(() => handleQuestion(data.question, signal)); }
  else if (data.type === "cancel") { questionController?.abort(); postMessage({ type: "cancelled" }); }
};
