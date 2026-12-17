import { test, expect } from "@playwright/test";
import MarkdownIt from "markdown-it";

test("assistant offers a shortcut to the latest conversation when scrolled up", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  for (const question of ["문서는 어떻게 찾나요?", "탭별 검색이 가능한가요?", "특정 위치를 공유할 수 있나요?", "댓글은 어떻게 남기나요?", "검색 결과가 없어요."]) {
    await page.locator("#assistant-chat-faq").getByRole("button", { name: question }).click();
  }
  const messages = page.locator("#assistant-messages");
  const shortcut = page.locator("#assistant-scroll-bottom");
  await expect(shortcut).toBeHidden();
  await messages.evaluate((element) => { element.scrollTop = 0; });
  await expect(shortcut).toBeVisible();
  await shortcut.click();
  await expect(shortcut).toBeHidden();
  expect(await messages.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThanOrEqual(1);
});

test("assistant shows actual preparation progress and answer writing state", async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class {
      constructor() { window.assistantWorker = this; }
      postMessage() {}
      terminate() {}
    };
  });
  await page.goto("./");
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  const input = page.getByRole("textbox", { name: "문서에 질문하기" });
  await input.fill("질문");
  await page.getByRole("button", { name: "보내기" }).click();
  await expect(input).toBeDisabled();
  await expect(input).toHaveAttribute("placeholder", "답변을 준비하고 있어요...");
  await page.evaluate(() => window.assistantWorker.onmessage({ data: { type: "status", phase: "preparing", done: 11, total: 18 } }));
  await expect(page.getByRole("progressbar", { name: "문서 인덱스 준비" })).toHaveAttribute("aria-valuenow", "61");
  await expect(page.locator(".assistant-pending")).toContainText("문서 조각 11 / 18개 · 61%");
  await page.evaluate(() => window.assistantWorker.onmessage({ data: { type: "status", phase: "answering" } }));
  await expect(page.locator(".assistant-pending")).toContainText("답변을 작성하고 있어요.");
  await page.evaluate(() => window.assistantWorker.onmessage({ data: { type: "result", answer: "답변", sources: [] } }));
  await expect(page.locator(".assistant-pending")).toHaveCount(0);
  await expect(page.locator(".assistant-message.bot")).toHaveText("답변");
  await expect(input).toBeEnabled();
  await expect(input).toHaveAttribute("placeholder", "궁금한 내용을 입력하세요");
});

test("assistant stops an answer and restores quick questions", async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class {
      constructor() { window.assistantWorker = this; }
      postMessage(data) { if (data.type === "cancel") queueMicrotask(() => this.onmessage({ data: { type: "cancelled" } })); }
      terminate() { this.terminated = true; }
    };
  });
  await page.goto("./");
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  const input = page.getByRole("textbox", { name: "문서에 질문하기" });
  await input.fill("첫 질문");
  await page.getByRole("button", { name: "보내기" }).click();
  await expect(page.locator("#assistant-chat-faq")).toBeHidden();
  await page.evaluate(() => { window.stoppedWorker = window.assistantWorker; });
  await page.getByRole("button", { name: "답변 생성 중지" }).click();
  await expect.poll(() => page.evaluate(() => window.stoppedWorker.terminated)).toBe(true);
  await expect(input).toBeEnabled();
  await expect(input).toBeFocused();
  await expect(page.locator("#assistant-chat-faq")).toBeVisible();
  await expect(page.locator(".assistant-pending")).toHaveCount(0);
  await page.evaluate(() => window.stoppedWorker.onmessage({ data: { type: "result", answer: "늦은 답변", sources: [] } }));
  await expect(page.locator(".assistant-message.bot")).toHaveCount(0);
  await input.fill("다음 질문");
  await page.getByRole("button", { name: "보내기" }).click();
  await page.evaluate(() => window.assistantWorker.onmessage({ data: { type: "result", answer: "새 답변", sources: [] } }));
  await expect(page.locator(".assistant-message.bot")).toHaveText("새 답변");
  await expect(page.locator("#assistant-chat-faq")).toBeVisible();
});

test("assistant panel can reopen while closing and respects reduced motion", async ({ page }) => {
  await page.goto("./");
  const toggle = page.locator("#assistant-toggle");
  const panel = page.locator("#assistant-panel");
  await toggle.click();
  await expect(panel).toBeVisible();
  await toggle.evaluate((button) => { button.click(); button.click(); });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(panel).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await toggle.click();
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
});

test("assistant welcome card appears above the overlapping header", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  const card = page.locator(".assistant-help-card");
  const header = page.locator(".assistant-head");
  const cardBox = await card.boundingBox();
  const headerBox = await header.boundingBox();
  expect(cardBox.y).toBeLessThan(headerBox.y + headerBox.height);
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".assistant-help-card") !== null, { x: cardBox.x + 8, y: cardBox.y + 8 })).toBe(true);
  await page.getByRole("button", { name: /문서에 질문하기/ }).click();
  await expect(page.getByRole("textbox", { name: "문서에 질문하기" })).toBeVisible();
});

test("assistant toggle stays aligned with back to top when resizing", async ({ page }) => {
  await page.goto("./");
  for (const width of [481, 480, 375]) {
    await page.setViewportSize({ width, height: 600 });
    const toggle = await page.locator("#assistant-toggle").boundingBox();
    const top = await page.locator("#back-to-top").boundingBox();
    expect(toggle.x + toggle.width / 2).toBeCloseTo(top.x + top.width / 2);
    expect(width - toggle.x - toggle.width).toBe(24);
  }
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 667 }]) {
  test(`assistant chat layout keeps its header and suggestions accessible at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("./");
    await page.getByRole("button", { name: "문서 도우미 열기" }).click();
    await page.getByRole("button", { name: "대화", exact: true }).click();
    const panel = await page.locator("#assistant-panel").boundingBox();
    const toolbar = await page.locator("#assistant-chat .assistant-toolbar").boundingBox();
    expect(Math.abs(toolbar.x - panel.x)).toBeLessThan(1);
    expect(Math.abs(toolbar.width - panel.width)).toBeLessThan(1);
    expect(toolbar.height).toBeCloseTo(56, 1);
    const chips = page.locator("#assistant-chat-faq");
    expect(await chips.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
    await expect(chips.getByRole("button")).toHaveCount(5);
    for (const button of await chips.getByRole("button").all()) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport();
      const visible = await button.evaluate((element) => {
        const button = element.getBoundingClientRect();
        const scroll = element.closest(".assistant-messages").getBoundingClientRect();
        return button.top >= scroll.top && button.bottom <= scroll.bottom;
      });
      expect(visible).toBe(true);
    }
    await expect(page.getByRole("textbox", { name: "문서에 질문하기" })).toBeInViewport();
    await page.getByRole("button", { name: "이전 대화" }).click();
    const historyHeader = await page.locator("#assistant-history-view .assistant-toolbar").boundingBox();
    expect(Math.abs(historyHeader.width - panel.width)).toBeLessThan(1);
  });
}

test("assistant FAQ and history deletion follow the panel flow", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "문서 찾기", exact: true }).click();
  await expect(page.locator(".assistant-message.user")).toHaveText("문서는 어떻게 찾나요?");
  await expect(page.locator(".assistant-message.bot")).toContainText("Ctrl K");
  await page.getByRole("button", { name: "이전 대화" }).click();
  await page.getByRole("button", { name: "이 대화 삭제" }).click();
  await expect(page.getByRole("dialog", { name: "이 대화를 삭제할까요?" })).toBeVisible();
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await expect(page.locator(".assistant-history-card")).toHaveCount(1);
  await page.getByRole("button", { name: "이 대화 삭제" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.locator("#assistant-history-empty")).toContainText("이전 대화가 없어요");
  await expect(page.locator(".assistant-history-footer")).toBeHidden();
});

test("document assistant loads and runs the real embedding model", async ({ page }) => {
  test.skip(!process.env.DOXEN_TEST_RAG_MODEL, "requires model download");
  test.setTimeout(240000);
  await page.goto("./");
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  await page.getByRole("textbox", { name: "문서에 질문하기" }).fill("Doxen");
  await page.getByRole("button", { name: "보내기" }).click();
  await expect(page.locator(".assistant-sources a").first()).toBeVisible({ timeout: 220000 });
  await expect(page.locator("#assistant-status")).not.toContainText("키워드 검색");
});

test("document assistant falls back to local search when models cannot load", async ({ page }) => {
  await page.addInitScript(() => {
    const OriginalWorker = window.Worker;
    window.__assistantRequests = [];
    window.Worker = class extends OriginalWorker {
      postMessage(data, ...args) {
        if (data?.type === "init" || data?.type === "ask") window.__assistantRequests.push({ type: data.type, hasSite: Boolean(data.site) });
        return super.postMessage(data, ...args);
      }
    };
  });
  await page.route("https://huggingface.co/**", (route) => route.abort());
  await page.goto("./");
  await expect(page.locator("#assistant-toggle")).toHaveCSS("background-color", "rgb(234, 179, 8)");
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  await expect(page.locator(".assistant-head")).toHaveCSS("background-color", "rgb(234, 179, 8)");
  await page.getByRole("textbox", { name: "문서에 질문하기" }).fill("Doxen");
  await page.getByRole("button", { name: "보내기" }).click();
  await expect(page.locator("#assistant-status")).toContainText("키워드 검색", { timeout: 30000 });
  await expect(page.locator(".assistant-sources a")).toHaveCount(0);
  const answer = await page.locator(".assistant-message.bot").textContent();
  await page.getByRole("textbox", { name: "문서에 질문하기" }).fill("Doxen 안내");
  await page.getByRole("button", { name: "보내기" }).click();
  await expect(page.locator(".assistant-message.bot")).toHaveCount(2);
  expect(await page.evaluate(() => window.__assistantRequests)).toEqual([
    { type: "init", hasSite: true }, { type: "ask", hasSite: false }, { type: "ask", hasSite: false },
  ]);
  await page.reload();
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(0);
  await page.getByRole("button", { name: "이전 대화" }).click();
  await page.locator(".assistant-history-card").getByRole("button", { name: /Doxen/ }).click();
  await expect(page.locator(".assistant-message.user").first()).toHaveText("Doxen");
  await expect(page.locator(".assistant-message.bot").first()).toHaveText(answer);
  await expect(page.locator(".assistant-sources a")).toHaveCount(0);
  await page.getByRole("button", { name: "새 대화" }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(0);
  const otherTab = await page.context().newPage();
  await otherTab.goto("./");
  await otherTab.getByRole("button", { name: "문서 도우미 열기" }).click();
  await otherTab.getByRole("button", { name: "대화", exact: true }).click();
  await otherTab.getByRole("button", { name: "이전 대화" }).click();
  await otherTab.locator(".assistant-history-card").getByRole("button", { name: /Doxen/ }).click();
  await expect(otherTab.locator(".assistant-message.user")).toHaveCount(2);
  await expect(otherTab.locator(".assistant-message.bot").first()).toHaveText(answer);
  await otherTab.reload();
  await otherTab.getByRole("button", { name: "문서 도우미 열기" }).click();
  await otherTab.getByRole("button", { name: "대화", exact: true }).click();
  await expect(otherTab.locator(".assistant-message")).toHaveCount(0);
  await otherTab.close();
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(page.locator("#assistant-panel")).toBeHidden();
});

test("document assistant preserves history from the previous tab storage", async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem(`doxen-assistant:${location.pathname}`, JSON.stringify([{ kind: "user", text: "기존 질문" }, { kind: "bot", text: "기존 답변" }]));
  });
  await page.goto("./");
  await page.getByRole("button", { name: "문서 도우미 열기" }).click();
  await page.getByRole("button", { name: "대화", exact: true }).click();
  await expect(page.locator(".assistant-message")).toHaveCount(0);
  await page.getByRole("button", { name: "이전 대화" }).click();
  await page.locator(".assistant-history-card").getByRole("button", { name: /기존 질문/ }).click();
  await expect(page.locator(".assistant-message.user")).toHaveText("기존 질문");
  await expect(page.locator(".assistant-message.bot")).toHaveText("기존 답변");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(`doxen-assistant:${location.pathname}`)));
  expect(saved.conversations[0].messages).toHaveLength(2);
  expect(await page.evaluate(() => sessionStorage.getItem(`doxen-assistant:${location.pathname}`))).toBeNull();
});

test("folder spreadsheet opens and switches sheets", async ({ page }) => {
  await page.route("**/site.json", (route) => route.fulfill({ json: {
    title: "문서", tabs: [{ slug: "guide", title: "안내" }],
    documents: [{ id: "guide/자료/보고서.xlsx", tab: "guide", path: "자료/보고서.xlsx", title: "보고서.xlsx", toc: [], sections: [], spreadsheet: { data: "./assets/sheets.json", file: "./assets/report.xlsx" } }],
  } }));
  await page.route("**/assets/sheets.json", (route) => route.fulfill({ json: [
    { sheet: "첫째", data: [["이름", 42]] },
    { sheet: "둘째", data: [["두 번째 시트"]] },
  ] }));
  await page.goto("./#/guide%2F%EC%9E%90%EB%A3%8C%2F");
  await page.locator(".folder-cards").getByRole("link", { name: "보고서.xlsx" }).click();
  await expect(page.locator(".spreadsheet-table")).toContainText("이름");
  await expect(page.locator(".spreadsheet-table")).toContainText("42");
  await expect(page.locator(".sheet-col-head")).toHaveText(["A", "B"]);
  await page.locator('[data-cell="0-1"]').click();
  await expect(page.locator(".sheet-name-box")).toHaveText("B1");
  await expect(page.locator(".sheet-formula-value")).toHaveText("42");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".sheet-name-box")).toHaveText("A1");
  await page.getByPlaceholder("시트에서 찾기 (Enter: 다음)").fill("42");
  await expect(page.locator(".sheet-find-count")).toHaveText("0/1");
  await page.getByRole("tab", { name: /둘째/ }).click();
  await expect(page.locator(".spreadsheet-table")).toContainText("두 번째 시트");
  await expect(page.getByRole("tab", { name: /둘째/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "펼치기" }).click();
  await expect(page.locator(".sheet-viewer")).toHaveClass(/is-full/);
  await page.getByRole("button", { name: "좁히기" }).click();
  await expect(page.locator(".sheet-viewer")).not.toHaveClass(/is-full/);
  await expect(page.getByRole("link", { name: "엑셀 파일 다운로드" })).toHaveAttribute("download", "보고서.xlsx");
});

test("Mermaid renders locally, preserves invalid sources and survives navigation", async ({ page }, testInfo) => {
  const source = [
    "# [개요] 회원가입 기능 흐름",
    "> **범위:** `/signup`에서 사업자 정보 확인, 회원·담당자 정보 입력, SMS 인증, 약관 동의, 가입 완료까지의 현재 프론트엔드 흐름 기준",
    "---",
    "## 1. 기능 목적",
    "- 신규 사업자의 사업자등록번호를 검증하고 사업자·계정·담당자 정보를 수집합니다.\n- 아이디 중복 확인과 담당자 SMS 인증, 필수 약관 동의가 모두 완료된 경우에만 가입을 요청합니다.\n- 기존 회원은 신규 가입이 아닌 계정 연동 흐름으로 안내합니다.",
    "## 2. 전체 구성",
    "| 단계 | 주요 입력·행동 | 완료 조건 |\n| --- | --- | --- |\n| **01 사업자 정보** | 상호명, 사업자등록번호 조회, 대표자·업태·주소·사업자등록증 등 입력 | 가입 가능한 사업자 검증과 필수 사업자 정보 입력 |\n| **02 회원 정보** | 아이디 중복확인, 비밀번호, 담당자·SMS 인증, 세금계산서 이메일, 약관 동의 | 아이디·SMS 인증·필수 약관 동의 완료 |\n| **가입 완료** | 가입 아이디·담당자 정보 요약과 관리자 검토 안내 표시 | 메인으로 돌아가기 |",
    "## 3. 클라이언트 · 서버 요청 흐름",
    "```mermaid\nsequenceDiagram\n    autonumber\n    participant C as 클라이언트\n    participant S as 서버\n    C->>S: 사업자 정보 확인\n    S-->>C: 검증 결과\n    C->>S: 회원가입 요청\n    S-->>C: 가입 완료\n```",
    "```\nsequenceDiagram\n    A->>B: 언어 표시 없는 시퀀스\n```",
    '```mermaid\nflowchart TD\n    A["현재 번호 확인 차단<br/>VERIFICATION_ATTEMPT_EXCEEDED"] --> B["VERIFICATION_INVALID_CODE"]\n    B --> C[인증번호 입력 대기] --> D[인증번호 확인 요청] --> E[완료]\n```',
    "```mermaid\ninvalid diagram syntax\n```",
    "```js\nconst message = '일반 코드는 유지';\n```",
  ].join("\n\n");
  await page.route("**/site.json", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const document = data.documents.find((item) => item.id === "guide/01-introduction");
    document.html = new MarkdownIt().render(source);
    document.title = "[개요] 회원가입 기능 흐름";
    await route.fulfill({ json: data });
  });
  const external = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1:")) external.push(request.url());
  });
  await page.setViewportSize({ width: 2048, height: 1200 });
  await page.goto("./#/guide%2F01-introduction");
  await expect(page.locator(".diagram > svg")).toHaveCount(3);
  await expect(page.locator(".diagram").first()).toContainText("사업자 정보 확인");
  const expand = page.getByRole("button", { name: "다이어그램 크게 보기" }).first();
  await expand.click();
  const modal = page.getByRole("dialog", { name: "다이어그램 크게 보기" });
  await expect(modal).toBeVisible();
  await modal.getByRole("button", { name: "100%", exact: true }).click();
  await expect(modal.locator("output")).toHaveText("100%");
  await modal.getByRole("button", { name: "확대", exact: true }).click();
  await expect(modal.locator("output")).toHaveText("125%");
  await modal.getByRole("button", { name: "축소", exact: true }).click();
  await expect(modal.locator("output")).toHaveText("100%");
  await modal.getByRole("button", { name: "화면 맞춤" }).click();
  await page.setViewportSize({ width: 910, height: 966 });
  const bounds = await modal.boundingBox();
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(966);
  const viewport = modal.locator(".diagram-viewport");
  const image = modal.locator(".diagram-canvas > svg");
  const area = await viewport.boundingBox();
  await expect.poll(async () => {
    const rect = await image.boundingBox();
    return Math.abs(rect.x + rect.width / 2 - area.x - area.width / 2);
  }).toBeLessThan(1);
  const before = await image.boundingBox();
  const px = area.x + area.width * 0.35;
  const py = area.y + area.height * 0.4;
  await page.mouse.move(px, py);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await image.boundingBox()).width).toBeGreaterThan(before.width);
  const after = await image.boundingBox();
  expect(Math.abs((px - before.x) / before.width - (px - after.x) / after.width)).toBeLessThan(0.005);
  expect(Math.abs((py - before.y) / before.height - (py - after.y) / after.height)).toBeLessThan(0.005);
  await page.mouse.down();
  await page.mouse.move(px + 70, py + 50, { steps: 5 });
  await page.mouse.up();
  const moved = await image.boundingBox();
  expect(Math.abs(moved.x - after.x - 70)).toBeLessThan(1);
  expect(Math.abs(moved.y - after.y - 50)).toBeLessThan(1);
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => (await image.boundingBox()).width).toBeLessThan(moved.width);
  await modal.getByRole("button", { name: "화면 맞춤" }).click();
  const fitted = await image.boundingBox();
  expect(fitted.x).toBeGreaterThanOrEqual(area.x);
  expect(fitted.y).toBeGreaterThanOrEqual(area.y);
  expect(fitted.x + fitted.width).toBeLessThanOrEqual(area.x + area.width + 1);
  expect(fitted.y + fitted.height).toBeLessThanOrEqual(area.y + area.height + 1);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(expand).toBeFocused();
  const flowchart = page.locator(".diagram").nth(2);
  const labelsFit = (diagram) => diagram.locator(".nodeLabel").evaluateAll((labels) => labels.map((label) => {
    const box = label.closest("foreignObject").getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(label);
    return [...range.getClientRects()].every((rect) => rect.right <= box.right + 1 && rect.bottom <= box.bottom + 1);
  }));
  expect(await labelsFit(flowchart)).toEqual(Array(5).fill(true));
  await expect(page.locator(".diagram").nth(2).locator(".nodeLabel").first()).toHaveCSS("word-break", "keep-all");
  await page.locator(".diagram").nth(2).getByRole("button", { name: "다이어그램 크게 보기" }).click();
  await expect(modal.locator(".nodeLabel").first()).toHaveCSS("word-break", "keep-all");
  expect(await labelsFit(modal)).toEqual(Array(5).fill(true));
  const screenFit = modal.getByRole("button", { name: "화면 맞춤" });
  const widthFit = modal.getByRole("button", { name: "너비 맞춤" });
  await expect(screenFit).toHaveAttribute("aria-pressed", "true");
  await expect(screenFit).toHaveCSS("background-color", "rgb(234, 244, 255)");
  await widthFit.click();
  await expect(widthFit).toHaveAttribute("aria-pressed", "true");
  await expect(widthFit).toHaveCSS("background-color", "rgb(234, 244, 255)");
  const scrollArea = modal.locator(".diagram-viewport");
  await expect.poll(() => scrollArea.evaluate((node) => ({
    fitsWidth: node.scrollWidth === node.clientWidth,
    overflowsHeight: node.scrollHeight > node.clientHeight,
  }))).toEqual({ fitsWidth: true, overflowsHeight: true });
  await expect.poll(() => scrollArea.evaluate((node) =>
    Math.abs(node.querySelector("svg").getBoundingClientRect().width - (node.clientWidth - 32))
  )).toBeLessThan(1);
  await scrollArea.hover();
  await page.mouse.wheel(0, 450);
  await expect.poll(() => scrollArea.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await modal.getByRole("button", { name: "화면 맞춤" }).click();
  await expect(widthFit).toHaveAttribute("aria-pressed", "false");
  await expect(modal.getByRole("button", { name: "화면 맞춤" })).toHaveAttribute("aria-pressed", "true");
  await expect(modal.getByRole("button", { name: "화면 맞춤" })).toHaveCSS("background-color", "rgb(234, 244, 255)");
  await expect.poll(() => scrollArea.evaluate((node) => node.scrollTop)).toBe(0);
  const arrow = modal.locator("path[marker-end]").first();
  expect(await arrow.evaluate((path) => {
    const reference = getComputedStyle(path).markerEnd.match(/#([^"')]+)/)?.[1];
    const marker = reference && document.getElementById(reference);
    return marker?.localName === "marker" && marker.closest("svg") === path.closest("svg");
  })).toBe(true);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(page.locator(".diagram-error")).toHaveCount(1);
  await expect(page.locator("pre code.language-mermaid")).toHaveText("invalid diagram syntax\n");
  await expect(page.locator("pre code.language-js")).toContainText("일반 코드는 유지");
  expect(await page.evaluate(() => document.fonts.check('16px "Noto Sans KR Variable"', "회원가입"))).toBe(true);
  expect(external).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("signup-desktop.png") });
  await page.locator(".diagram").first().screenshot({ path: testInfo.outputPath("sequence-diagram.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("#tabs").getByRole("link", { name: "레퍼런스" }).click();
  await expect(page.locator(".diagram")).toHaveCount(0);
  await page.goBack();
  await expect(page.locator(".diagram > svg")).toHaveCount(3);
});

test("logo, tabs and folders prefer their root README", async ({ page }) => {
  const documents = [
    ["guide", "first.md", "첫 문서"],
    ["guide", "README.md", "가이드 홈"],
    ["guide", "자료/README.md", "자료 소개"],
    ["guide", "자료/문서.md", "자료 문서"],
    ["api", "first.md", "API 첫 문서"],
    ["api", "README.md", "API 홈"],
  ].map(([tab, path, title]) => ({
    id: `${tab}/${path.replace(/\.md$/, "")}`, tab, path, title,
    html: `<h1>${title}</h1>`, toc: [], sections: [],
  }));
  await page.route("**/site.json", (route) => route.fulfill({ json: {
    title: "Doxen", tabs: [{ slug: "guide", title: "가이드" }, { slug: "api", title: "API" }], documents,
    home: { id: "__home", path: "README.md", title: "프로젝트 소개", html: "<h1>프로젝트 소개</h1>", toc: [], sections: [] },
  } }));
  await page.goto("./");
  await expect(page.locator("article h1")).toHaveText("프로젝트 소개");
  await expect(page.locator(".toc")).toBeHidden();
  await expect(page.locator(".compact-toc")).toBeHidden();
  await page.locator("#documents summary a").getByText("자료", { exact: true }).click();
  await expect(page.locator("article h1")).toHaveText("자료 소개");
  await page.reload();
  await expect(page.locator("article h1")).toHaveText("자료 소개");
  await page.locator("#tabs").getByText("API", { exact: true }).click();
  await expect(page.locator("article h1")).toHaveText("API 홈");
  await page.locator(".brand").click();
  await expect(page.locator("article h1")).toHaveText("프로젝트 소개");
  await page.locator("#tabs").getByText("가이드", { exact: true }).click();
  await expect(page.locator("article h1")).toHaveText("가이드 홈");
  await expect(page.locator(".toc")).toBeHidden();
});

test("folders show immediate child cards and sidebar labels follow the active tab", async ({ page }, testInfo) => {
  const documents = [
    ["policy", "0. 공통 데이터 정의/01. 회원", "01. 회원"],
    ["policy", "0. 공통 데이터 정의/02. 상품", "02. 상품"],
    ["policy", "0. 공통 데이터 정의/상세/01. 가격", "01. 가격"],
    ["policy", "0. 공통 데이터 정의/상세/02. 주문", "02. 주문"],
    ["api", "소개", "API 소개"],
  ].map(([tab, path, title]) => ({
    id: `${tab}/${path}`, tab, path: `${path}.md`, title,
    html: `<h1>${title}</h1><h2 id="details">상세 내용</h2>`,
    toc: [{ title: "상세 내용", level: 2, anchor: "details" }],
    sections: [],
  }));
  await page.route("**/site.json", (route) => route.fulfill({ json: {
    title: "pharmaresearch",
    tabs: [{ slug: "policy", title: "정책" }, { slug: "api", title: "API 문서" }],
    documents,
  } }));
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto("./");
  await expect(page.locator(".sidebar .eyebrow")).toHaveText("정책");
  const folder = page.locator("#documents summary a").getByText("0. 공통 데이터 정의", { exact: true });
  await folder.click();
  await expect(page.locator("article h1")).toHaveText("0. 공통 데이터 정의");
  await expect(folder).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".folder-cards a")).toHaveText(["01. 회원", "02. 상품", "상세"]);
  await expect(page.locator(".toc")).toBeHidden();
  await expect(page.locator("#pagination")).toBeHidden();
  await page.reload();
  await expect(page.locator("article h1")).toHaveText("0. 공통 데이터 정의");
  await page.screenshot({ path: testInfo.outputPath("folder-desktop.png") });
  await page.locator(".folder-cards").getByRole("link", { name: "상세", exact: true }).click();
  await expect(page.locator(".folder-cards a")).toHaveText(["01. 가격", "02. 주문"]);
  await expect(page.locator("#breadcrumb a")).toHaveText(["정책", "0. 공통 데이터 정의", "상세"]);
  await expect(page.locator("#breadcrumb a").nth(1)).toHaveAttribute("href", `#/${encodeURIComponent("policy/0. 공통 데이터 정의/")}`);
  await expect(page.locator("#breadcrumb a").last()).toHaveAttribute("aria-current", "page");
  await page.locator(".folder-cards").getByRole("link", { name: "01. 가격", exact: true }).click();
  await expect(page.locator("article h1")).toHaveText("01. 가격");
  await expect(page.locator("#breadcrumb a")).toHaveText(["정책", "0. 공통 데이터 정의", "상세", "01. 가격"]);
  await page.locator("#breadcrumb a").getByText("상세", { exact: true }).click();
  await expect(page.locator("article h1")).toHaveText("상세");
  await page.locator(".folder-cards").getByRole("link", { name: "01. 가격", exact: true }).click();
  await expect(page.locator(".toc")).toBeVisible();
  await expect(page.locator("#pagination")).toBeVisible();
  await page.goBack();
  await expect(page.locator("article h1")).toHaveText("상세");
  await page.setViewportSize({ width: 390, height: 844 });
  const cards = page.locator(".folder-cards a");
  const first = await cards.nth(0).boundingBox();
  const second = await cards.nth(1).boundingBox();
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("folder-mobile.png") });
  await page.locator("#tabs").getByRole("link", { name: "API 문서" }).click();
  await expect(page.locator(".sidebar .eyebrow")).toHaveText("API 문서");
  await expect(page.locator("article h1")).toHaveText("API 소개");
});

test("tabs, relative links, Korean heading deep links and refresh work under a hosting subpath", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("./#/guide%2F01-introduction");
  await expect(page.locator("article h1")).toHaveText("팀의 지식을 한곳에");
  await expect(page.locator("#breadcrumb a")).toHaveText(["시작하기", "01-introduction"]);
  await page
    .getByRole("navigation", { name: "문서 탭" })
    .getByRole("link", { name: "레퍼런스" })
    .click();
  await expect(page.locator("article h1")).toHaveText("설정 레퍼런스");
  await page
    .getByRole("navigation", { name: "문서 탭" })
    .getByRole("link", { name: "시작하기" })
    .click();
  await page
    .locator("article")
    .getByRole("link", { name: "작성 가이드" })
    .click();
  await expect(page.locator("article h1")).toHaveText("문서 작성 가이드");
  await page
    .locator("article")
    .getByRole("link", { name: "설정 레퍼런스" })
    .click();
  await expect(page).toHaveURL(/%ED%83%AD-%EC%84%A4%EC%A0%95/);
  await page.reload();
  await expect(page.locator("article h1")).toHaveText("설정 레퍼런스");
  await expect(page.locator("#tabs [aria-current]")).toHaveText("레퍼런스");
  expect(errors).toEqual([]);
});

test("global Korean search locates a section and highlights matching content", async ({
  page,
}) => {
  await page.goto("./");
  await page.locator("#open-search").click();
  await page.getByRole("searchbox", { name: "전체 문서 검색" }).fill("산출물");
  await expect(page.locator("#results .result")).toHaveCount(1);
  await expect(page.locator("#results .result strong")).toHaveText("용어 사전");
  await page.locator("#global-search").press("ArrowDown");
  await expect(page.locator("#results .result")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#search-dialog")).not.toBeVisible();
  await expect(page.locator("article mark")).toHaveText("산출물");
  const tableSearch = page.getByRole("searchbox", { name: "팀 용어 빠르게 찾기" });
  await tableSearch.fill("산출물");
  const overlap = page.locator("article mark[data-hit]:not([data-table-hit]) mark[data-table-hit]");
  await expect(overlap).toHaveText("산출물");
  await expect(overlap).toHaveCSS("background-color", "rgb(234, 179, 8)");
  await expect(overlap).toHaveCSS("box-shadow", "none");
  await tableSearch.fill("");
  await expect(page.locator("article mark[data-hit]")).toHaveText("산출물");
  await expect(page.locator("#page-search")).toHaveCount(0);
  await expect(page).toHaveURL(/%EC%9A%A9%EC%96%B4-%EC%82%AC%EC%A0%84/);
  await page.locator("#open-search").click();
  await page.locator("#global-search").fill("존재하지않는검색어");
  await expect(page.locator("#results .result")).toHaveCount(0);
  await expect(page.locator("#search-count")).toHaveText(
    "일치하는 내용이 없습니다.",
  );
  // Search inputs consume the first Escape to clear their value in Chromium.
  await page.locator("#global-search").fill("");
  await page.keyboard.press("Escape");
  await expect(page.locator("#search-dialog")).not.toBeVisible();
});

test("table searches are automatic and keep filters independent", async ({ page }) => {
  await page.goto("./#/guide%2F01-introduction");
  await expect(page.locator(".document-find")).toHaveCount(0);
  await expect(page.locator("[data-table-search]")).toHaveCount(2);
  const tables = page.locator("article table");
  const first = page.getByRole("searchbox", { name: "문서를 연결하는 방법 표 검색" });
  const second = page.getByRole("searchbox", { name: "팀 용어 빠르게 찾기" });
  await first.fill("검색");
  await expect(tables.nth(0).locator("tbody tr:visible")).toHaveCount(2);
  await second.fill("산출물");
  await expect(first).toHaveValue("검색");
  await expect(tables.nth(0).locator("tbody tr:visible")).toHaveCount(2);
  await expect(tables.nth(1).locator("tbody tr:visible")).toHaveCount(1);
  await expect(tables.nth(1).locator("tbody tr:visible")).toContainText("산출물");
  await expect(tables.nth(1).locator("tbody tr:visible mark[data-hit]")).toHaveText("산출물");
  await second.fill("");
  await expect(tables.nth(1).locator("mark[data-hit]")).toHaveCount(0);
  await expect(tables.nth(1).locator("tbody tr:visible")).toHaveCount(4);
  await expect(tables.nth(0).locator("tbody tr:visible")).toHaveCount(2);
  await first.fill("없는검색어");
  await expect(tables.nth(0).locator("tbody tr:visible")).toHaveCount(0);
  await expect(tables.nth(0).locator("thead")).toBeVisible();
  await first.fill("   ");
  await expect(tables.nth(0).locator("tbody tr:visible")).toHaveCount(3);
  await page.locator("article").getByRole("link", { name: "작성 가이드" }).click();
  await expect(page.locator("[data-table-search]")).toHaveCount(0);
});

test("wide view expands the article and keeps side panels on large screens", async ({ page }) => {
  await page.setViewportSize({ width: 2200, height: 850 });
  await page.goto("./#/guide%2F03-section-template");
  const article = page.locator("#article");
  const heading = article.getByRole("heading", { name: "2. 검색 실행" });
  const toggle = page.getByRole("switch", { name: "화면 너비에 맞추기" });
  await expect(heading).toBeVisible();
  await page.getByLabel("문서 액션 더보기").click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.focus();
  await heading.evaluate((element) => {
    window.scrollBy(0, element.getBoundingClientRect().top - 1);
  });
  const initial = await heading.boundingBox();
  const width = (await article.boundingBox()).width;
  const headerBounds = await page.locator(".site-header > header").boundingBox();
  const tabBounds = await page.locator(".tab-bar").boundingBox();

  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".document-actions")).toHaveAttribute("open", "");
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.locator(".toc")).toBeVisible();
  expect((await article.boundingBox()).width).toBeGreaterThan(width);
  expect(await page.locator(".site-header > header").boundingBox()).toEqual(headerBounds);
  expect(await page.locator(".tab-bar").boundingBox()).toEqual(tabBounds);
  expect((await heading.boundingBox()).y).toBeCloseTo(initial.y, 0);

  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".document-actions")).toHaveAttribute("open", "");
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.locator(".toc")).toBeVisible();
  expect((await article.boundingBox()).width).toBeCloseTo(width);
  expect((await heading.boundingBox()).y).toBeCloseTo(initial.y, 0);
});

test("wide view folds panels at the width boundary and preserves the reading anchor", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 2200, height: 850 });
  await page.goto("./#/guide%2F03-section-template");
  await page.getByLabel("문서 액션 더보기").click();
  await page.getByRole("switch", { name: "화면 너비에 맞추기" }).click();
  const heading = page.getByRole("heading", { name: "2. 검색 실행" });
  await heading.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top - 150));
  await page.waitForTimeout(50);
  const initial = (await heading.boundingBox()).y;
  for (const width of [1951, 1952, 1440, 1100, 2200]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.locator("body")).toHaveClass(width < 1952 ? /is-wide-collapsed/ : /is-wide-view(?!.*is-wide-collapsed)/);
    if (width < 1952) {
      await expect(page.locator("#document-sidebar")).toBeHidden();
      await expect(page.locator("#document-toc")).toBeHidden();
    } else {
      await expect(page.locator("#document-sidebar")).toBeVisible();
      await expect(page.locator("#document-toc")).toBeVisible();
    }
    const articleBounds = await page.locator("#article").boundingBox();
    expect(articleBounds.width).toBeCloseTo(Math.min(1280, width - 48), 0);
    expect(articleBounds.x + articleBounds.width / 2).toBeCloseTo(width / 2, 0);
    const header = await page.locator(".site-header > header").evaluate(node => {
      const box = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      return { left: box.left + parseFloat(css.paddingLeft), right: box.right - parseFloat(css.paddingRight) };
    });
    expect(articleBounds.x).toBeCloseTo(header.left, 0);
    expect(articleBounds.x + articleBounds.width).toBeCloseTo(header.right, 0);
    expect((await heading.boundingBox()).y).toBeCloseTo(initial, 0);
  }
});

test("wide view opens navigation at the edges without moving the document", async ({ page }) => {
  page.setDefaultTimeout(5000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.goto("./#/guide%2F03-section-template");
  await page.getByLabel("문서 액션 더보기").click();
  await page.getByRole("switch", { name: "화면 너비에 맞추기" }).click();
  const sidebar = page.locator("#document-sidebar");
  const toc = page.locator("#document-toc");
  const documents = page.getByRole("button", { name: "문서 목록", exact: true });
  const contents = page.getByRole("button", { name: "목차", exact: true });
  const table = page.locator("article table").first();
  await table.waitFor();
  await page.evaluate(() => window.scrollTo(0, 250));
  const readingPosition = () => table.evaluate((node) => ({
    scroll: window.scrollY,
    width: node.getBoundingClientRect().width,
    contentWidth: document.querySelector("main").getBoundingClientRect().width,
  }));
  const initial = await readingPosition();
  expect(initial.scroll).toBeGreaterThan(0);
  await documents.hover();
  await expect(sidebar).toBeHidden();
  await documents.click();
  await expect(sidebar).toBeVisible();

  await page.mouse.move(150, 250);
  await expect(documents).toHaveAttribute("aria-expanded", "true");
  expect(await readingPosition()).toEqual(initial);
  await page.mouse.move(700, 400);
  await expect(sidebar).toBeVisible();
  await page.locator(".wide-nav-backdrop").click({ position: { x: 700, y: 400 } });
  await expect(sidebar).toBeHidden();
  await contents.hover();
  await expect(toc).toBeVisible();
  expect(await readingPosition()).toEqual(initial);
  await page.keyboard.press("Escape");
  await expect(toc).toBeHidden();
  await expect(contents).toBeFocused();
  expect(await readingPosition()).toEqual(initial);

  await page.keyboard.press("Enter");
  await expect(toc).toBeVisible();
  // Keyboard-opened navigation must survive the mouse-leave close delay.
  await page.mouse.move(700, 400);
  await page.waitForTimeout(350);
  await expect(toc).toBeVisible();
  const sectionLink = toc.getByRole("link", { name: "2. 검색 실행" });
  const previousHeading = await page.locator("article h1").elementHandle();
  await sectionLink.focus();
  await sectionLink.press("Enter");
  await expect(toc).toBeHidden();
  await expect(page).toHaveURL(/03-section-template\//);
  expect(await previousHeading.evaluate((heading) => heading.isConnected)).toBe(true);
  await expect(page.locator("body")).toHaveClass(/is-wide-view/);
  await expect(page.locator("#content")).toBeFocused();

  await documents.press("Enter");
  await expect(page.locator(".wide-nav-backdrop")).toBeVisible();
  await page.locator(".wide-nav-backdrop").click({ position: { x: 700, y: 170 } });
  await expect(sidebar).toBeHidden();
  await documents.press("Enter");
  await sidebar.locator('a[href$="01-introduction"]').click();
  await expect(page).toHaveURL(/01-introduction$/);
  await expect(sidebar).toBeHidden();
  await expect(page.locator("body")).toHaveClass(/is-wide-view/);
});

test("reading section follows anchor navigation, scrolling and the document end", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const toc = ["first", "second", "last"].map((id, index) => ({ id, anchor: id, title: `Section ${index + 1}`, level: 2 }));
  await page.route("**/site.json", (route) => route.fulfill({ json: {
    title: "Reading guide", tabs: [{ slug: "guide", title: "Guide" }],
    documents: [{ id: "guide/reading", tab: "guide", path: "reading.md", title: "Reading guide", toc, sections: [],
      html: '<h1>Reading guide</h1>' + toc.map(({ id, title }, index) => `<h2 id="${id}">${title}</h2><p style="height:${index === 2 ? 60 : 700}px">Section content</p>`).join("") }],
  } }));
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.goto("./#/guide%2Freading");
  const current = page.locator('#toc a[aria-current="location"]');
  await expect(current).toHaveText("Section 1");
  await page.locator("#toc a").nth(1).click();
  await expect(current).toHaveText("Section 2");
  await page.getByLabel("문서 액션 더보기").click();
  await page.getByRole("switch", { name: "화면 너비에 맞추기" }).click();
  await page.mouse.click(700, 110);
  await page.getByRole("button", { name: "목차", exact: true }).hover();
  await expect(current).toHaveText("Section 2");
  await expect(page.locator(".mini-toc-lines i").nth(1)).toHaveClass(/is-current-section/);
  await page.locator("#toc a").last().click();
  await expect(current).toHaveText("Section 3");
  await expect(page.locator(".mini-toc-lines i").last()).toHaveClass(/is-current-section/);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(current).toHaveText("Section 1");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(current).toHaveText("Section 3");
  await expect(page.getByText(/\d+% 읽음/)).toHaveCount(0);
});

test("Markdown tables wrap to fit the viewport", async ({ page }) => {
  const description = "최근 연동 실패 건수를 집계하고 전체 오류 목록을 표시합니다. ".repeat(4).trim();
  const wideRow = (cell) => `| ${Array(12).fill(cell).join(" | ")} |`;
  const html = new MarkdownIt().render([
    "| No. | 기능명 | 기능 역할 | 비고 |",
    "| --- | --- | --- | --- |",
    `| 1 | SAP 연동 오류 | ${description} | ${description} |`,
    "",
    wideRow("기능명"),
    wideRow("---"),
    wideRow("SAP 연동 오류"),
  ].join("\n"));
  await page.route("**/site.json", (route) => route.fulfill({ json: {
    title: "문서",
    tabs: [{ slug: "guide", title: "안내" }],
    documents: [{ id: "guide/table", tab: "guide", path: "table.md", title: "이슈 모니터링", toc: [], sections: [], html }],
  } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./#/guide%2Ftable");
  const tables = page.locator("article .table-scroll");
  await expect(tables).toHaveCount(2);
  const layout = await tables.first().evaluate((element) => {
    const table = element.querySelector("table");
    const cells = table.tBodies[0].rows[0].cells;
    const range = document.createRange();
    range.selectNodeContents(cells[2]);
    return {
      fits: element.scrollWidth === element.clientWidth,
      longCellWraps: range.getClientRects().length > 1,
      pageFits: document.documentElement.scrollWidth === window.innerWidth,
    };
  });
  expect(layout).toEqual({ fits: true, longCellWraps: true, pageFits: true });
  await expect.poll(() => tables.last().evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("desktop and mobile layouts stay within the viewport", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("./");
  await expect(page.locator("article h1")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("article h1")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("mobile.png"),
    fullPage: true,
  });
  await page.locator("#open-search").click();
  await expect(page.locator("#global-search")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("section tables filter by any cell and restore rows on clear", async ({ page }) => {
  await page.goto("./#/guide%2F03-section-template");
  await expect(page.locator("article h2")).toHaveCount(4);
  await expect(page.locator("[data-table-search]")).toHaveCount(3);
  await expect(page.locator(".section-tools + .table-scroll > table")).toHaveCount(3);
  const section = page.locator(".search-section").nth(0);
  const input = page.getByRole("searchbox", { name: "문서 준비 검색", exact: true });
  await expect(section.locator("tbody tr:visible")).toHaveCount(6);
  await input.fill("문서");
  await expect(section.locator("tbody tr:visible")).toHaveCount(3);
  await expect(section.locator("thead")).toBeVisible();
  await expect(page.locator(".search-section").nth(1).locator("tbody tr:visible")).toHaveCount(5);
  await input.fill("markdown");
  await expect(section.locator("tbody tr:visible")).toHaveCount(2);
  await input.fill("번호 추가");
  await expect(section.locator("tbody tr:visible")).toHaveCount(1);
  await input.fill("없는검색어");
  await expect(section.locator("tbody tr:visible")).toHaveCount(0);
  await input.fill("");
  await expect(section.locator("tbody tr:visible")).toHaveCount(6);
});


test("configured color reaches navigation, focus and search highlights", async ({ page }) => {
  await page.goto("./#/guide%2F01-introduction");
  await expect(page.locator("#tabs a.active")).toHaveCSS("color", "rgb(234, 179, 8)");
  await expect(page.locator("#documents a.selected")).toHaveCSS("color", "rgb(234, 179, 8)");
  await expect(page.locator("#breadcrumb a").first()).toHaveCSS("color", "rgb(234, 179, 8)");
  await page.locator("#open-search").click();
  await page.locator("#global-search").fill("산출물");
  await expect(page.locator("#global-search")).toBeFocused();
  await expect(page.locator(".global-search-field")).toHaveCSS("border-color", "rgb(234, 179, 8)");
  const highlight = "color(srgb 0.979412 0.92549 0.757843)";
  await expect(page.locator("#results mark").first()).toHaveCSS("background-color", highlight);
  await page.locator("#results .result").click();
  await expect(page.locator("article mark")).toHaveCSS("background-color", highlight);
  await expect(page.locator("#tabs a.active")).toHaveCSS("border-bottom-color", "rgb(234, 179, 8)");
});

test("comments attach a selected passage and remain expanded", async ({ page }) => {
  let saved;
  const comments = [];
  await page.route("**/site.json", (route) => route.fulfill({ json: {
    title: "문서", tabs: [{ slug: "guide", title: "안내" }],
    documents: [{ id: "guide/test", tab: "guide", path: "test.md", title: "테스트", toc: [], sections: [], html: "<h1>테스트</h1><p>선택할 문장입니다.</p>" }],
  } }));
  await page.route("**/__doxen/comments**", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: comments });
    saved = route.request().postDataJSON();
    const item = { ...saved, author: "member@example.com", created_at: new Date().toISOString() };
    comments.push(item);
    return route.fulfill({ status: 201, json: item });
  });
  await page.goto("./");
  const paragraph = page.locator("#article p").first();
  await expect(paragraph.locator("..").locator(".comment-trigger")).toHaveCount(1);
  await paragraph.evaluate((node) => {
    const range = document.createRange();
    range.setStart(node.firstChild, 0);
    range.setEnd(node.firstChild, 3);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await paragraph.dispatchEvent("mouseup");
  await page.getByRole("button", { name: "댓글 추가" }).click();
  await expect(paragraph.locator(".comment-draft-highlight")).toHaveText("선택할");
  await expect(paragraph.locator("..").locator(".comment-selection")).toHaveCount(0);
  await expect(paragraph.locator("..").locator(".comment-header")).toHaveCount(0);
  await paragraph.locator("..").getByLabel("댓글 내용").fill("확인해 주세요");
  await expect(paragraph.locator(".comment-draft-highlight")).toHaveText("선택할");
  await expect(paragraph.locator("..").locator(".comment-foot")).toBeHidden();
  await paragraph.locator("..").getByRole("button", { name: "댓글 등록" }).click();
  await expect(page.locator(".comment-panel .comment-card-head")).toContainText("member@example.com");
  expect(saved.quote).toBe("선택할");
  await expect(paragraph.locator(".comment-draft-highlight")).toHaveCount(0);
  await expect(paragraph.locator(".comment-highlight")).toHaveText("선택할");
  await expect(page.getByText("확인해 주세요", { exact: true })).toBeVisible();
  await paragraph.locator("..").getByLabel("댓글 내용").fill("두 번째 댓글");
  await paragraph.locator("..").getByRole("button", { name: "댓글 등록" }).click();
  await expect(page.getByText("확인해 주세요", { exact: true })).toBeVisible();
  await expect(page.getByText("두 번째 댓글")).toBeVisible();
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await page.getByRole("button", { name: "댓글 2개 더보기" }).click();
  await expect(page.getByText("확인해 주세요", { exact: true })).toBeVisible();
  await expect(page.getByText("두 번째 댓글")).toBeVisible();
  await expect(page.locator(".comment-list details, .comment-list summary")).toHaveCount(0);
});

test('history comparison hides comments until the original document returns', async ({ page }) => {
  const html = '<h1>테스트</h1><p>현재 본문</p>';
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [], sections: [], html,
      history: { url: 'history.json', count: 2, latestVersion: 'v2' } }],
  } }));
  await page.route('**/history.json', (route) => route.fulfill({ json: { versions: [
    { version: 'v2', html }, { version: 'v1', html: '<h1>테스트</h1><p>이전 본문</p>' },
  ] } }));
  await page.route('**/__doxen/comments**', (route) => route.fulfill({ json: [
    { id: '1', block: JSON.stringify(['테스트', 0]), quote: '테스트', author: 'a@example.com', body: '댓글', created_at: '2026-11-11T00:00:00Z' },
  ] }));
  await page.goto('./');
  const trigger = page.locator('.document-title .comment-trigger');
  await trigger.click();
  await page.locator('.doc-diff-entry').click();
  await expect(page.locator('.doc-diff-root')).toBeVisible();
  await expect(trigger).toBeHidden();
  await expect(page.locator('.comment-panel:visible')).toHaveCount(0);
  await page.getByLabel('문서 액션 더보기').click();
  await expect(page.locator('#show-all-comments')).toBeHidden();
  await page.getByLabel('문서 액션 더보기').click();
  const title = page.locator('.document-title h1');
  await title.evaluate((node) => window.getSelection().selectAllChildren(node));
  await title.dispatchEvent('mouseup');
  await expect(page.locator('.comment-selection-trigger')).toBeHidden();
  await page.locator('.doc-diff-entry').click();
  await expect(trigger).toBeVisible();
  await trigger.click();
  await expect(page.getByRole('textbox', { name: '댓글 내용' })).toBeFocused();
});

test('table cell comments stay usable without adding horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 900 });
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{
      id: 'guide/test', tab: 'guide', path: 'test.md', title: '이슈 모니터링', toc: [{ title: '연동 오류', anchor: 'errors', level: 2 }], sections: [],
      html: '<h1>이슈 모니터링</h1><h2 id="errors">연동 오류</h2><table><thead><tr><th>기능명</th><th>비고</th></tr></thead><tbody><tr><td>SAP 연동 오류</td><td>처리 내역</td></tr></tbody></table>',
    }],
  } }));
  await page.route('**/__doxen/comments**', (route) => {
    const comment = {
      id: '1', block: JSON.stringify(['처리 내역', 0]),
      author: 'a@example.com', body: '기존 댓글', quote: '', created_at: '2026-11-11T00:00:00Z',
    };
    return route.request().method() === 'POST'
      ? route.fulfill({ status: 201, json: { ...comment, ...route.request().postDataJSON(), id: '2', mine: true } })
      : route.fulfill({ json: [comment] });
  });
  await page.goto('./#/guide%2Ftest');
  const table = page.locator('.table-scroll');
  const overflow = () => table.evaluate((element) => element.scrollWidth - element.clientWidth);
  const trigger = table.getByRole('button', { name: /댓글 \d+개 더보기/ });
  await expect(trigger).toBeVisible();
  await expect.poll(overflow).toBe(0);
  const cell = table.locator('td').first();
  await expect(cell.locator('.comment-trigger')).toBeHidden();
  await cell.locator('.comment-anchor').evaluate((anchor) => {
    window.getSelection().setBaseAndExtent(anchor.firstChild, 0, anchor.firstChild, 3);
  });
  await cell.dispatchEvent('mouseup');
  await page.getByRole('button', { name: '댓글 추가' }).click();
  const input = cell.getByLabel('댓글 내용');
  await expect(input).toBeFocused();
  await expect(cell.locator('.comment-draft-highlight')).toHaveText('SAP');
  const cellBounds = await cell.boundingBox();
  expect((await cell.locator('.comment-panel').boundingBox()).y).toBeGreaterThan(cellBounds.y);
  await page.keyboard.press('Escape');
  await trigger.click();
  const panel = table.locator('.comment-panel:not([hidden])');
  await expect(panel.getByText('기존 댓글')).toBeInViewport();
  const card = await panel.boundingBox();
  const content = await page.locator('main#content').boundingBox();
  expect(card.x).toBeCloseTo(content.x + content.width, 0);
  await panel.locator('textarea').fill('새 셀 댓글');
  await panel.getByRole('button', { name: '댓글 등록' }).click();
  await expect(panel.getByText('새 셀 댓글')).toBeInViewport();
  expect(await overflow()).toBe(0);
  await page.getByLabel("문서 액션 더보기").click();
  await page.getByRole("switch", { name: "화면 너비에 맞추기" }).click();
  await page.keyboard.press("Escape");
  for (const width of [1800, 2200, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator("body")).toHaveClass(/has-comments/);
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    const bounds = await panel.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(await overflow()).toBe(0);
    await page.keyboard.press("Escape");
  }
});

test('comment panels open beside the document and stay within the viewport', async ({ page }) => {
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [{ title: '본문', anchor: 'body', level: 2 }], sections: [], html: '<h1>테스트</h1><h2 id="body">본문</h2><p>댓글이 있는 문단입니다.</p>' }],
  } }));
  await page.route('**/__doxen/comments**', (route) => route.fulfill({ json: [{ id: '1', block: JSON.stringify(['댓글이 있는 문단입니다.', 0]), author: 'a@example.com', body: '내용', quote: '', created_at: '2026-11-11T00:00:00Z' }] }));
  for (const width of [1800, 1400, 1200, 1000, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./');
    const trigger = page.getByRole('button', { name: '댓글 1개 더보기' });
    await expect(trigger).toBeVisible();
    const buttonBox = await trigger.boundingBox();
    const articleBox = await page.locator('#article').boundingBox();
    expect(buttonBox.x).toBeGreaterThanOrEqual(articleBox.x + articleBox.width - 1);
    expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(width);
    if (width >= 1200) {
      const toc = page.locator('.toc');
      await expect(toc).toBeVisible();
      const tocBox = await toc.boundingBox();
      expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(tocBox.x);
    } else {
      const toggle = page.getByRole('button', { name: '☰ 목차' });
      await expect(toggle).toBeVisible();
      await toggle.click();
      await expect(page.locator('#compact-toc-links')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#compact-toc-links')).toBeHidden();
    }
    await trigger.click();
    const panel = page.locator('.comment-anchor > .comment-panel:not([hidden])');
    await expect(panel).toBeVisible();
    const card = await panel.boundingBox();
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(width);
    if (width >= 1600) await expect(page.locator('body')).toHaveClass(/comment-card-open/);
    const content = await page.locator('main#content').boundingBox();
    expect(card.x).toBeCloseTo(Math.min(content.x + content.width, width - 16 - card.width), 0);
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await expect(page.locator('body')).not.toHaveClass(/comment-card-open/);
  }
});

test('long comments scroll with the full comment list', async ({ page }) => {
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [], sections: [], html: '<h1>테스트</h1><p>문단입니다.</p>' }],
  } }));
  await page.route('**/__doxen/comments**', (route) => route.fulfill({ json: [{ id: '1', block: JSON.stringify(['문단입니다.', 0]), author: 'a@example.com', body: '긴 댓글입니다.\n'.repeat(80), quote: '', created_at: '2026-11-11T00:00:00Z' }] }));
  await page.goto('./');
  await page.getByRole('button', { name: '댓글 1개 더보기' }).click();
  const sizes = await page.locator('.comment-list').evaluate((list) => {
    const body = list.querySelector('.comment-body');
    return { listScrollable: list.scrollHeight > list.clientHeight, bodyScrollable: body.scrollHeight > body.clientHeight, bodyOverflow: getComputedStyle(body).overflowY };
  });
  expect(sizes).toEqual({ listScrollable: true, bodyScrollable: false, bodyOverflow: 'visible' });
  const frame = page.locator('.comment-list-frame');
  await expect(frame).toHaveClass(/has-below/);
  await expect(frame).not.toHaveClass(/has-above/);
  await page.locator('.comment-list').evaluate((list) => { list.scrollTop = list.scrollHeight; });
  await expect(frame).toHaveClass(/has-above/);
  await expect(frame).not.toHaveClass(/has-below/);
  const initialHeight = await page.locator('.comment-list').evaluate((list) => list.clientHeight);
  await page.setViewportSize({ width: 1280, height: 500 });
  const shorterHeight = await page.locator('.comment-list').evaluate((list) => list.clientHeight);
  expect(shorterHeight).toBeLessThan(initialHeight);
});

test('long table of contents fades in the scroll direction', async ({ page }) => {
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: Array.from({ length: 40 }, (_, i) => ({ title: `항목 ${i}`, anchor: `item-${i}`, level: 2 })), sections: [], html: '<h1>테스트</h1>' }],
  } }));
  await page.setViewportSize({ width: 1600, height: 700 });
  await page.goto('./');
  const frame = page.locator('.toc-frame');
  const toc = page.locator('#toc');
  await expect(frame).toHaveClass(/has-below/);
  await expect(frame).not.toHaveClass(/has-above/);
  expect(await toc.evaluate((node) => getComputedStyle(node).scrollbarWidth)).toBe('none');
  await toc.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect(frame).toHaveClass(/has-above/);
  await expect(frame).not.toHaveClass(/has-below/);
});

test('selected text across formatting remains visible while composing and clears on close', async ({ page }) => {
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [], sections: [], html: '<h1>테스트</h1><p>시작 <strong>강조 문구</strong> 끝</p>' }],
  } }));
  await page.route('**/__doxen/comments**', (route) => route.fulfill({ json: [] }));
  await page.goto('./');
  const paragraph = page.locator('#article p').first();
  await expect(paragraph.locator('..').locator('.comment-trigger')).toHaveCount(1);
  await paragraph.evaluate((node) => {
    const range = document.createRange();
    range.setStart(node.firstChild, 1);
    range.setEnd(node.querySelector('strong').firstChild, 2);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await paragraph.dispatchEvent('mouseup');
  await page.getByRole('button', { name: '댓글 추가' }).click();
  await expect(paragraph.locator('.comment-draft-highlight')).toHaveCount(2);
  await page.getByLabel('댓글 내용').filter({ visible: true }).fill('임시 댓글');
  await expect(paragraph.locator('.comment-draft-highlight')).toHaveCount(2);
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await expect(paragraph.locator('.comment-draft-highlight')).toHaveCount(0);
  await expect(paragraph).toHaveText('시작 강조 문구 끝');
});

test('comment link opens the correct document and comment', async ({ page }) => {
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [], sections: [], html: '<h1>테스트</h1><p>첫 문단</p><p>대상 문단</p>' }],
  } }));
  await page.route('**/__doxen/comments**', (route) => route.fulfill({ json: [
    { id: 'other', block: JSON.stringify(['첫 문단', 0]), author: 'a@example.com', body: '첫 댓글', quote: '', created_at: '2026-11-11T00:00:00Z' },
    { id: 'target', block: JSON.stringify(['대상 문단', 0]), author: 'b@example.com', body: '찾는 댓글', quote: '', created_at: '2026-11-11T00:00:00Z' },
  ] }));
  await page.goto('./#/guide%2Ftest/comment/target');
  const target = page.locator('[data-comment-id="target"]');
  await expect(target).toBeVisible();
  await expect(target).toContainText('찾는 댓글');
  await expect(page.locator('[data-comment-id="other"]')).toBeHidden();
  await expect(page.locator('textarea:focus')).toHaveCount(0);
});

test("GitHub menu opens the last file diff and falls back to the repository", async ({ page }) => {
  const diffUrl = `https://github.com/example/docs/commit/${"a".repeat(40)}#diff-${"b".repeat(64)}`;
  await page.route("**/site.json", (route) => route.fulfill({ json: {
    title: "문서", repository: "https://github.com/example/docs", tabs: [{ slug: "guide", title: "가이드" }],
    documents: ["one", "two"].map((id) => ({
      id: `guide/${id}`, tab: "guide", path: `${id}.md`, title: id, html: `<h1>${id}</h1>`, toc: [], sections: [],
      modified: { date: "2026-01-02T00:00:00Z", author: "작성자", ...(id === "one" ? { diffUrl } : {}) },
    })),
  } }));
  await page.goto("./#/guide%2Fone");
  const metadata = page.locator(".document-modified");
  await expect(metadata.getByRole("link")).toHaveCount(0);
  await page.getByLabel("문서 액션 더보기").click();
  const link = page.getByRole("link", { name: "GitHub 저장소 바로가기" });
  await expect(metadata).toContainText("작성자");
  await expect(link).toHaveAttribute("href", diffUrl);
  await expect(link).toHaveAttribute("target", "_blank");
  await page.goto("./#/guide%2Ftwo");
  await expect(metadata).toContainText("작성자");
  await page.getByLabel("문서 액션 더보기").click();
  await expect(link).toHaveAttribute("href", "https://github.com/example/docs");
});

test("search filters by a tab tag and Backspace removes it", async ({ page }) => {
  await page.route("**/site.json", (route) => route.fulfill({ json: {
    title: "문서", tabs: [{ slug: "policy", title: "정책" }, { slug: "api", title: "API 문서" }],
    documents: ["policy", "api"].map((tab) => ({ id: `${tab}/one`, tab, path: "one.md", title: tab, html: `<h1>${tab}</h1>`, toc: [], sections: [{ title: tab, text: "공통 검색어", anchor: "" }], modified: { date: "2026-01-02T00:00:00Z", author: "작성자" } })),
  } }));
  await page.goto("./");
  await expect(page.locator(".document-modified")).toContainText("작성자");
  await page.getByRole("button", { name: /검색/ }).first().click();
  const input = page.locator("#global-search");
  await input.fill("#API 문서 ");
  await expect(page.locator("#search-tag-label")).toHaveText("# API 문서");
  await input.fill("공통");
  await expect(page.locator("#results .result")).toHaveCount(1);
  await expect(page.locator("#results .result")).toContainText("API 문서");
  await input.fill("");
  await input.press("Backspace");
  await expect(page.locator("#search-tag")).toBeHidden();
  await input.fill("공통");
  await expect(page.locator("#results .result")).toHaveCount(2);
});

test('nested list items each support comments and align their buttons', async ({ page }) => {
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [], sections: [], html: '<h1>테스트</h1><ol><li>상위 항목<ol><li>하위 항목</li></ol></li></ol>' }],
  } }));
  await page.route('**/__doxen/comments**', (route) => route.fulfill({ json: [] }));
  await page.goto('./');
  const items = page.locator('#article li');
  for (const item of await items.all()) {
    const anchor = item.locator(':scope > .comment-anchor');
    await expect(anchor.locator(':scope > .comment-trigger')).toHaveCount(1);
    const offset = await anchor.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node.firstChild);
      const text = range.getBoundingClientRect();
      const button = node.querySelector('.comment-trigger').getBoundingClientRect();
      return Math.abs((text.top + text.bottom - button.top - button.bottom) / 2);
    });
    expect(offset).toBeLessThan(3);
    await anchor.locator(':scope > .comment-trigger').click({ force: true });
    await expect(anchor.locator(':scope > .comment-panel')).toBeVisible();
    await page.keyboard.press('Escape');
  }
  const anchor = items.first().locator(':scope > .comment-anchor');
  await anchor.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node.firstChild);
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
  });
  await anchor.dispatchEvent('mouseup');
  await expect(page.getByRole('button', { name: '댓글 추가' })).toBeVisible();
});

test('line comments align with and highlight the whole block', async ({ page }) => {
  await page.route('**/site.json', (route) => route.fulfill({ json: {
    title: '문서', tabs: [{ slug: 'guide', title: '안내' }],
    documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [], sections: [], html: '<h2>제목</h2><p>첫 줄<br>두 번째 <strong>줄</strong></p>' }],
  } }));
  await page.route('**/__doxen/comments**', (route) => route.fulfill({ json: [] }));
  await page.goto('./');
  for (const block of await page.locator('#article h2, #article p').all()) {
    const anchor = block.locator('..');
    const offset = await block.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const content = range.getBoundingClientRect();
      const button = node.parentElement.querySelector('.comment-trigger').getBoundingClientRect();
      return Math.abs((content.top + content.bottom - button.top - button.bottom) / 2);
    });
    expect(offset).toBeLessThan(3);
    await anchor.locator('.comment-trigger').click({ force: true });
    await expect(block.locator('.comment-draft-highlight')).not.toHaveCount(0);
    const highlighted = await block.locator('.comment-draft-highlight').allTextContents();
    expect(highlighted.join('')).toBe((await block.textContent()));
    await page.keyboard.press('Escape');
    await expect(block.locator('.comment-draft-highlight')).toHaveCount(0);
  }
});

test('Markdown download provides the original file', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('문서 액션 더보기').click();
  const link = page.getByRole('link', { name: '문서 다운로드' });
  await expect(link).toHaveAttribute('download', /\.md$/);
  const href = await link.getAttribute('href');
  const response = await page.request.get(href);
  expect(response.ok()).toBeTruthy();
  expect(await response.text()).toContain('# ');
});

test("API reference uses custom document routes and opens description diagrams from buttons", async ({ page }) => {
  await page.route('**/site.json', route => route.fulfill({ json: {
    title:'API', tabs:[{slug:'reference',title:'API'}], documents:[{id:'reference/index',tab:'reference',path:'index.md',title:'API',toc:[],sections:[],apiReference:true}],
  }}));
  await page.route('**/api-reference/spec-metadata.json', route => route.fulfill({json:{available:true}}));
  await page.route('**/api-reference/documentation.json', route => route.fulfill({json:{
    openapi:'3.0.3',info:{title:'API',version:'1'},paths:{'/members':{get:{summary:'회원 조회',tags:['회원'],responses:{200:{description:'성공'}},'x-doc-description':'<details><summary>회원 흐름</summary><div class="mermaid">flowchart LR\n A[조회]-->B[완료]</div></details>'}}},
  }}));
  await page.goto('./#/reference%2Findex/');
  await expect(page.getByRole('heading',{name:'회원 조회'})).toBeVisible();
  await expect(page.locator('.api-reference-view').locator('svg')).toHaveCount(0);
  await page.getByRole('button',{name:'회원 흐름'}).click();
  const modal = page.getByRole('dialog',{name:'다이어그램 크게 보기'});
  await expect(modal.locator('svg')).toContainText('조회');
  await modal.getByRole('button',{name:'전체화면',exact:true}).click();
  await expect(modal.getByRole('button',{name:'전체화면 종료'})).toBeVisible();
  await modal.getByRole('button',{name:'전체화면 종료'}).click();
  await modal.getByRole('button',{name:'다이어그램 닫기'}).click();
  await page.locator('.api-reference-view').getByRole('link',{name:'이 API 링크'}).click();
  await expect(page).toHaveURL(/reference%2Findex\/GET%20%2Fmembers/);
});

test('comment resolution, reopening and own deletion update the document', async ({ page }) => {
  await page.addInitScript(() => { window.__DOXEN_SITE__ = undefined; });
  const block = JSON.stringify(['댓글 테스트 문단', 0]);
  const comments = [{ id: 'one', block, author: 'me@example.com', mine: true, body: '내 댓글', quote: '', resolved: 0, created_at: '2026-11-11T00:00:00Z' }];
  await page.route('**/site.json', (route) => route.fulfill({ json: { title: 'Doxen', tabs: [{ slug: 'guide', title: '가이드' }], documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [], sections: [], html: '<h1>테스트</h1><p>댓글 테스트 문단</p>' }] } }));
  await page.route('**/__doxen/comments**', async (route) => {
    const method = route.request().method();
    if (method === 'GET') return route.fulfill({ json: comments });
    if (method === 'PATCH') comments.forEach((item) => { item.resolved = route.request().postDataJSON().resolved; });
    if (method === 'PUT') comments[0].body = route.request().postDataJSON().body.trim();
    if (method === 'DELETE') comments.splice(0, 1);
    return route.fulfill({ status: 204 });
  });
  await page.goto('./#/guide%2Ftest');
  await page.getByRole('button', { name: '댓글 1개 더보기' }).click();
  await page.getByRole('button', { name: '해결 완료로 표시' }).click();
  await expect(page.getByRole('button', { name: '댓글 1개 더보기' })).toBeHidden();
  await page.getByLabel('문서 액션 더보기').click();
  await page.getByRole('button', { name: '댓글 모두 보기' }).click();
  await page.getByRole('tab', { name: '해결됨 1' }).click();
  await page.getByRole('button', { name: /내 댓글/ }).click();
  await page.getByRole('button', { name: '미해결로 변경' }).click();
  await page.getByRole('button', { name: '내 댓글 수정' }).click();
  await page.getByRole('textbox', { name: '댓글 수정' }).fill('취소할 내용');
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.locator('.comment-body')).toHaveText('내 댓글');
  await page.getByRole('button', { name: '내 댓글 수정' }).click();
  await page.getByRole('textbox', { name: '댓글 수정' }).fill('수정한 댓글');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.locator('.comment-body')).toHaveText('수정한 댓글');
  await page.getByRole('button', { name: '내 댓글 삭제' }).click();
  await expect(page.getByRole('dialog', { name: '댓글을 삭제할까요?' })).toBeVisible();
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.locator('.comment-body')).toHaveText('수정한 댓글');
  await page.getByRole('button', { name: '내 댓글 삭제' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '삭제', exact: true }).click();
  await expect(page.locator('.comment-panel .comment-body')).toHaveCount(0);
});


test('document actions show icons, share the page and close outside', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/site.json', async (route) => {
    const response = await route.fetch();
    const data = await response.json(); data.repository = 'https://github.com/example/docs';
    for (const doc of data.documents) if (doc.modified) delete doc.modified.diffUrl;
    await route.fulfill({ json: data });
  });
  await page.goto('./#/guide%2F01-introduction');
  const actions = page.locator('.document-actions');
  const rightOffset = await actions.evaluate((node) => node.closest('.tab-bar').getBoundingClientRect().right - node.getBoundingClientRect().right);
  expect(Math.abs(rightOffset)).toBeLessThan(1);
  await page.getByLabel('문서 액션 더보기').click();
  await expect(page.getByRole('button', { name: '댓글 모두 보기' })).toBeVisible();
  await expect(page.getByRole('button', { name: '공유하기' })).toBeVisible();
  const github = page.getByRole('link', { name: 'GitHub 저장소 바로가기' });
  await expect(github).toHaveAttribute('href', 'https://github.com/example/docs');
  await expect(github).toHaveCSS('text-decoration-line', 'none');
  await expect(page.locator('.document-actions-menu svg')).toHaveCount(7);
  await expect(page.locator('.document-actions-menu > :not([role=separator])')).toHaveText(['Markdown 복사', '문서 다운로드', '댓글 모두 보기', '공유하기', '화면 너비에 맞추기', 'GitHub 저장소 바로가기']);
  await expect(page.locator('.document-actions-divider')).toBeVisible();
  const gap = await page.locator('.document-actions-menu').evaluate((menu) => menu.getBoundingClientRect().top - menu.previousElementSibling.getBoundingClientRect().bottom);
  expect(gap).toBe(8);
  await page.getByRole('button', { name: '공유하기' }).click();
  await expect(page.getByText('링크가 복사되었습니다')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  await page.locator('#breadcrumb').click();
  await expect(actions).not.toHaveAttribute('open', '');
  await page.getByLabel('문서 액션 더보기').click();
  await page.keyboard.press('Escape');
  await expect(actions).not.toHaveAttribute('open', '');
});


test('document list and table of contents remain visible when the viewport narrows', async ({ page }) => {
  await page.goto('./#/guide%2F01-introduction');
  for (const width of [1440, 1100, 800, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator('#document-sidebar')).toBeVisible();
    if (width <= 700) await expect(page.locator('#document-toc')).toBeHidden();
    else await expect(page.locator('#document-toc')).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/is-wide-view/);
  }
});

test('header and navigation stay visible while scrolling and preserve heading anchors', async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto('./#/guide%2F01-introduction');
    await expect(page.locator('#문서를-연결하는-방법')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 650));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    const bounds = await page.locator('.site-header').boundingBox();
    expect(Math.abs(bounds.y)).toBeLessThan(1);
    await expect(page.locator('#open-search')).toBeVisible();
    await expect(page.locator('#tabs')).toBeVisible();
    await page.evaluate(() => document.querySelector('#문서를-연결하는-방법').scrollIntoView());
    const heading = await page.locator('#문서를-연결하는-방법').boundingBox();
    expect(heading.y).toBeGreaterThanOrEqual(bounds.height);
  }
});


test('comment avatars use the server-assigned colors including the current viewer', async ({ page }) => {
  const block = JSON.stringify(['색상 확인 문단', 0]);
  await page.route('**/site.json', (route) => route.fulfill({ json: { title: '문서', tabs: [{ slug: 'guide', title: '안내' }], documents: [{ id: 'guide/test', tab: 'guide', path: 'test.md', title: '테스트', toc: [], sections: [], html: '<h1>테스트</h1><p>색상 확인 문단</p>' }] } }));
  await page.route('**/__doxen/comments**', (route) => route.fulfill({
    headers: { 'X-Doxen-Viewer': 'me%40example.com', 'X-Doxen-Avatar-Index': '1' },
    json: [
      { id: '1', block, author: 'first@example.com', avatar_index: 0, body: '첫 댓글', quote: '', created_at: '2026-11-11T00:00:00Z' },
      { id: '2', block, author: 'me@example.com', avatar_index: 1, mine: true, body: '내 댓글', quote: '', created_at: '2026-11-11T00:00:00Z' },
    ],
  }));
  await page.goto('./#/guide%2Ftest');
  const trigger = page.getByRole('button', { name: '댓글 2개 더보기' });
  await expect(trigger.locator('.comment-avatar').nth(0)).toHaveCSS('background-color', 'rgb(47, 107, 79)');
  await expect(trigger.locator('.comment-avatar').nth(1)).toHaveCSS('background-color', 'rgb(62, 91, 169)');
  await trigger.click();
  const panel = page.locator('.comment-panel:not([hidden])');
  await expect(panel.locator('.comment-card-head .comment-avatar').nth(1)).toHaveCSS('background-color', 'rgb(62, 91, 169)');
  await expect(panel.locator('.comment-input-row .comment-avatar')).toHaveText('M');
  await expect(panel.locator('.comment-input-row .comment-avatar')).toHaveCSS('background-color', 'rgb(62, 91, 169)');
});
