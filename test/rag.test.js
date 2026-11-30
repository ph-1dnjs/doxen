import { test } from "node:test";
import assert from "node:assert/strict";
import { chunksForSite, identifyChunks, indexVersion, rankChunks, searchTerms, selectCandidates, expandContext, verifyAnswer, verifyWithinBudget, locateEvidence, quantities, normalizeCitations, parseVerification, prepareVectorIndex, prepareSearch, fitContext, byteTokenBound, answerSystemPrompt } from "../client/rag.js";

test("local verification retries individual sources when the combined prompt is too long", async () => {
  const sources = [{ text: "관계없는 내용" }, { text: "비밀번호 변경 주기는 90일입니다." }];
  const verify = (claim, candidates) => verifyWithinBudget(claim, candidates,
    async (input) => !input.includes("[1]") || !input.includes("[2]"),
    async (input) => input.includes("90일") ? { supported: true, evidence: [{ source: 2, quote: "비밀번호 변경 주기는 90일입니다." }] } : { supported: false, evidence: [] });
  const result = await verifyAnswer("비밀번호 변경 주기는 90일입니다. [1][2]", sources, verify);
  assert.equal(result.stage, "ok");
  assert.equal(result.answer, "비밀번호 변경 주기는 90일입니다. [2]");
  assert.equal((await verifyWithinBudget("주장", [{ number: 1, text: "본문" }], async () => false, async () => { throw Error("not called"); })), null);
});

test("RAG includes home and document sections with working encoded anchors", () => {
  const site = { home: { id: "__home", title: "홈", sections: [{ title: "소개", anchor: "", text: "홈 본문" }] }, documents: [
    { id: "가이드/설치", title: "설치", sections: [{ title: "시작 하기", anchor: "시작-하기", text: "설치 안내" }] },
    { id: "sheet", spreadsheet: {}, sections: [] },
  ] };
  const chunks = chunksForSite(site);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[1].href, "#/%EA%B0%80%EC%9D%B4%EB%93%9C%2F%EC%84%A4%EC%B9%98/%EC%8B%9C%EC%9E%91-%ED%95%98%EA%B8%B0");
});

test("retrieval narrows a large corpus and matches Korean spacing variants", () => {
  const chunks = Array.from({ length: 4436 }, (_, i) => ({ title: `문서 ${i}`, heading: "일반 안내", text: "관계없는 내용" }));
  chunks[3123] = { title: "본인 인증 정책", heading: "인증 번호 발송", text: "문자 발송 제한과 재전송 정책" };
  const candidates = selectCandidates(chunks, "본인인증 인증번호 발송 케이스 정책");
  assert.ok(candidates.length <= 24);
  assert.equal(candidates[0], chunks[3123]);
  assert.deepEqual(selectCandidates(chunks, ""), []);
});

test("hybrid retrieval combines semantic and lexical matches and handles no result", () => {
  const chunks = [{ title: "계정", heading: "접근", text: "열람자 추가" }, { title: "설정", heading: "배포", text: "배포 명령" }];
  assert.equal(rankChunks(chunks, "새 팀원 권한", [[1, 0], [0, 1]], [1, 0])[0], chunks[0]);
  assert.equal(rankChunks(chunks, "배포", null, null)[0], chunks[1]);
  assert.deepEqual(rankChunks(chunks, "관련없음", null, null), []);
});


test("context expansion preserves anchors, adds parent and adjacent pieces, and deduplicates", () => {
  const chunks = chunksForSite({ documents: [{ id: "policy", title: "정책", toc: [
    { anchor: "parent", level: 1 }, { anchor: "child", level: 2 },
  ], sections: [
    { anchor: "parent", title: "공통", text: "공통 조건" },
    { anchor: "child", title: "발송", text: "가".repeat(1500) },
  ] }] });
  const expanded = expandContext(chunks, [chunks[1], chunks[1]]);
  assert.deepEqual(expanded, [chunks[1], chunks[2], chunks[0]]);
  assert.equal(expanded[2].href, "#/policy/parent");
});

test("claim verification rejects invented numbers, unquoted evidence and missing citations", async () => {
  const sources = [{ text: "비밀번호 변경 주기는 90일입니다." }];
  const verify = async () => ({ supported: true, evidence: "변경 주기는 90일입니다." });
  const checked = await verifyAnswer("변경 주기는 90일입니다. [1]\n7일 전에 알립니다. [1]", sources, verify);
  assert.equal(checked.stage, "ok");
  assert.match(checked.answer, /변경 주기는 90일/);
  assert.doesNotMatch(checked.answer, /7일 전에/);
  assert.match(checked.answer, /제외/);
  assert.equal((await verifyAnswer("변경 주기는 90일입니다. [1]", sources, async () => ({ supported: true, evidence: "없는 문구" }))).stage, "mapping");
  assert.equal((await verifyAnswer("변경 주기는 90일입니다. [1]", sources, async () => ({ supported: false, evidence: "변경 주기는 90일입니다." }))).stage, "verification");
  assert.equal((await verifyAnswer("변경 주기는 90일입니다. [1]", sources, async () => { throw Error("offline"); })).stage, "verifier_unavailable");
  await assert.rejects(verifyAnswer("변경 주기는 90일입니다. [1]", sources, async () => { throw Object.assign(Error("quota"), { fatal: true }); }), /quota/);
  const uncited = await verifyAnswer("근거 없는 설명입니다.", sources, async () => ({ supported: false, evidence: [] }));
  assert.equal(uncited.stage, "verification");
  assert.match(uncited.claims[0].reason, /^missing_citation/);
});

test("quantities compare numbers with units, not digits alone", async () => {
  const sources = [{ title: "정책", heading: "인증", text: "인증번호는 5분 동안 유효하다.\n최근 세 번의 이력은 사용할 수 없다.\n번호는 10~11자리이다." }];
  const verify = (quote) => async () => ({ supported: true, evidence: [{ source: 1, quote }] });
  assert.equal((await verifyAnswer("인증번호는 5일 동안 유효합니다. [1]", sources, verify("인증번호는 5분 동안 유효하다."))).stage, "verification");
  assert.equal((await verifyAnswer("인증번호는 5분간 유효합니다. [1]", sources, verify("인증번호는 5분 동안 유효하다."))).stage, "ok");
  assert.equal((await verifyAnswer("최근 3회 이력은 다시 쓸 수 없습니다. [1]", sources, verify("최근 세 번의 이력은 사용할 수 없다."))).stage, "ok");
  assert.equal((await verifyAnswer("최근 4회 이력은 다시 쓸 수 없습니다. [1]", sources, verify("최근 세 번의 이력은 사용할 수 없다."))).stage, "verification");
  assert.deepEqual(quantities("10~11자리, 1,000원").map(({ number }) => number), ["10", "11", "1000"]);
});

test("evidence survives whitespace, markup and split quotes but never invented wording", async () => {
  const text = "다음 조건을 모두 충족하면 변경을 권고한다.\n마지막 비밀번호 변경일로부터 90일 이상 지났다.\n유예 기간도 끝났다.";
  assert.equal(locateEvidence(text, "변경을 권고한다.  마지막 비밀번호 변경일로부터 **90일** 이상"), text.split("\n").slice(0, 2).join("\n"));
  assert.equal(locateEvidence(text, "1. 유예 기간도 끝났다"), "유예 기간도 끝났다.");
  assert.equal(locateEvidence(text, "60일 이상 지났다"), null);
  const sources = [{ text }];
  const ok = await verifyAnswer("마지막 변경 후 90일이 지나고 유예가 끝나면 변경을 권고합니다.【1†L1】", sources, async () => ({ supported: true,
    evidence: [{ source: 1, quote: "변경을 권고한다. 마지막 비밀번호 변경일로부터 90일 이상 지났다." }, { source: 1, quote: "유예 기간도 끝났다" }] }));
  assert.equal(ok.stage, "ok");
  assert.match(ok.answer, /\[1\]$/);
  assert.ok(ok.sources[0].evidence.every((quote) => text.includes(quote)));
  const partlyInvented = await verifyAnswer("90일이 지나면 잠깁니다. [1]", sources, async () => ({ supported: true, evidence: [{ source: 1, quote: "90일 이상 지났다" }, { source: 1, quote: "계정을 잠근다" }] }));
  assert.equal(partlyInvented.stage, "mapping");
});

test("a citation verified for one claim cannot validate another claim", async () => {
  const sources = [{ text: "정책 하나" }, { text: "정책 둘" }];
  const verify = async (claim, candidates) => { const source = candidates.find((item) => item.text === claim); return source ? { supported: true, evidence: [{ source: source.number, quote: source.text }] } : { supported: false, evidence: [] }; };
  const checked = await verifyAnswer("정책 하나 [1]\n정책 둘 [1] [2]", sources, verify);
  assert.match(checked.answer, /정책 둘 \[2\]/);
  assert.doesNotMatch(checked.answer, /정책 둘.*\[1\]/);
  // A wrong or missing number is corrected to the source that holds the fact.
  const corrected = await verifyAnswer("정책 둘 [1]\n정책 하나 [9]\n정책 셋 [1]", sources, verify, { parallel: true });
  assert.equal(corrected.answer, "정책 둘 [2]\n정책 하나 [1]\n일부 내용은 근거를 확인하지 못해 제외했습니다.");
  assert.deepEqual(corrected.sources.map(({ number, evidence }) => [number, evidence]), [[1, ["정책 하나"]], [2, ["정책 둘"]]]);
});

test("answers separate missing information from failed generation", async () => {
  const never = async () => { throw Error("not called"); };
  assert.equal((await verifyAnswer("", [{ text: "본문" }], never)).stage, "generation");
  assert.equal((await verifyAnswer("NO_EVIDENCE", [{ text: "본문" }], never)).stage, "no_evidence");
  assert.equal((await verifyAnswer("확인 불가: 변경일 확인 화면", [{ text: "본문" }], never)).stage, "no_evidence");
  const partial = await verifyAnswer("정책 본문 [1]\n확인 불가: 변경일 확인 화면\n확인 불가: 주기는 30일", [{ text: "정책 본문" }], async () => ({ supported: true, evidence: "정책 본문" }));
  assert.equal(partial.answer, "정책 본문 [1]\n문서에서 확인하지 못한 내용: 변경일 확인 화면");
});

test("model output variants are parsed without guessing", () => {
  assert.equal(normalizeCitations("가【1】 나[출처 2] 다[1, 3] 라[BOS]"), "가[1] 나[2] 다[1][3] 라[BOS]");
  assert.deepEqual(parseVerification("결과:\n```json\n{\"supported\":true,\"evidence\":[]}\n```"), { supported: true, evidence: [] });
  assert.equal(parseVerification("{\"supported\":\"true\"}"), null);
  assert.equal(parseVerification(""), null);
});

test("question words and particles do not hide exact terms", () => {
  assert.deepEqual(searchTerms("비밀번호 유효기간은 며칠이야?"), ["비밀번호", "유효기간"]);
  assert.deepEqual(searchTerms("변경 주기가 어떻게 돼?"), ["변경", "주기"]);
  const chunks = [{ title: "정책", heading: "기타", text: "며칠 어떻게 안내" }, { title: "정책", heading: "계정", text: "유효 기간 안내" }];
  assert.deepEqual(rankChunks(chunks, "유효기간은 며칠이야?", null, null), [chunks[1]]);
});

test("chunk IDs change only when their own content changes", async () => {
  const site = (text, extra = []) => ({ documents: [...extra, { id: "a", title: "A", modified: { date: "2026-01-01" }, sections: [{ anchor: "x", title: "X", text }] }] });
  const ids = async (value) => (await identifyChunks(chunksForSite(value))).map((chunk) => chunk.id);
  const [before] = await ids(site("내용"));
  const shifted = await ids(site("내용", [{ id: "b", title: "B", sections: [{ anchor: "", title: "B", text: "새 문서" }] }]));
  assert.equal(shifted[1], before);
  const redated = site("내용"); redated.documents[0].modified.date = "2026-02-02";
  assert.equal((await ids(redated))[0], before);
  assert.notEqual((await ids(site("바뀐 내용")))[0], before);
  const version = async (value) => indexVersion(await identifyChunks(chunksForSite(value)));
  assert.equal(await version(site("내용")), await version(redated));
  assert.notEqual(await version(site("내용")), await version(site("바뀐 내용")));
});

test("sections keep facts whole and the rest of a section beats parent introductions", () => {
  const line = "조건 " + "가".repeat(300);
  const chunks = chunksForSite({ documents: [{ id: "p", title: "정책", toc: [{ anchor: "h", level: 1 }, { anchor: "c", level: 2 }], sections: [
    { anchor: "h", title: "제목뿐", text: "제목뿐" }, { anchor: "c", title: "C", text: Array(7).fill(line).join("\n") }] }] });
  assert.ok(chunks.every((chunk) => chunk.heading === "C" && chunk.text.split("\n").every((part) => part === line)));
  const parent = { href: "#/parent", text: "소개" };
  const list = [parent, ...[1, 2].map((n) => ({ href: "#/s", parentHref: "#/parent", text: `${n}` }))];
  assert.deepEqual(expandContext(list, [list[1]], 2), [list[1], list[2]]);
});

test("persistent vector index reuses unchanged chunks and prunes removed chunks", async () => {
  const cache = new Map();
  const embedded = [];
  const hooks = { keyFor: async (text) => text, read: async (key) => cache.get(key),
    write: async (key, value) => cache.set(key, value), embed: async (text) => { embedded.push(text); return [1]; },
    prune: async (keys) => { for (const key of cache.keys()) if (!keys.has(key)) cache.delete(key); } };
  const chunks = [{ title: "A", heading: "첫째", text: "정책" }, { title: "B", heading: "둘째", text: "기존" }];
  const vectors = await prepareVectorIndex(chunks, hooks);
  assert.equal(embedded.length, 2);
  const index = prepareSearch(chunks);
  rankChunks(chunks, "정책", vectors, [1], 5, index);
  rankChunks(chunks, "둘째", vectors, [1], 5, index);
  assert.equal(embedded.length, 2);
  await prepareVectorIndex([chunks[0], { ...chunks[1], text: "변경" }], hooks);
  assert.equal(embedded.length, 3);
  assert.equal(cache.size, 2);
  assert.ok(![...cache.keys()].some((key) => key.includes("기존")));
  await prepareVectorIndex([chunks[0]], hooks);
  assert.equal(cache.size, 1);
  assert.equal(embedded.length, 3);
});


test("context budget accounts for prompt, question and answer reserve and keeps whole chunks", async () => {
  const sources = [{ title: "정책", heading: "조건", text: "가".repeat(400) }, { title: "정책", heading: "예외", text: "나".repeat(400) }];
  // Room for the prompt and exactly one of the two chunks.
  const limit = byteTokenBound(answerSystemPrompt) + 768 + 128 + 1500;
  const selected = await fitContext(sources, "질문", byteTokenBound, limit);
  assert.equal(selected.length, 1);
  assert.equal(selected[0], sources[0]);
  assert.deepEqual(await fitContext(sources, "긴".repeat(3000), byteTokenBound, limit), []);
});

test("index progress includes cached chunks and ends at total", async () => {
  const progress = [];
  const chunks = [{ title: "A", heading: "B", text: "C" }, { title: "D", heading: "E", text: "F" }];
  await prepareVectorIndex(chunks, { keyFor: async (x) => x, read: async () => [1], write: async () => {}, embed: async () => { throw Error("cached"); }, progress: (done, total) => progress.push([done, total]) });
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
});


test("unresolved evidence cannot be turned into a confirmed claim", async () => {
  const sources = [{ text: "인증번호 만료 시간은 TBD" }];
  const result = await verifyAnswer("인증번호 만료 시간은 정해져 있습니다 [1]", sources, async () => ({ supported: true, evidence: sources[0].text }));
  assert.equal(result.stage, "verification");
  assert.equal(result.claims[0].reason, "unresolved");
  const stated = await verifyAnswer("인증번호 만료 시간은 확정되지 않았습니다 [1]", sources, async () => ({ supported: true, evidence: sources[0].text }));
  assert.equal(stated.stage, "ok");
  const unsettled = [{ text: "미정산 금액은 다음 달 지급한다." }];
  assert.equal((await verifyAnswer("미정산 금액은 다음 달 지급합니다 [1]", unsettled, async () => ({ supported: true, evidence: unsettled[0].text }))).stage, "ok");
});
