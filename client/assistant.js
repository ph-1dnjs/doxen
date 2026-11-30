export function initAssistant(site) {
  if (site.assistant?.provider === "workers-ai-free")
    document.querySelector("#assistant-privacy").textContent = "검색한 문서 일부와 질문을 Cloudflare Workers AI로 전송합니다. 대화는 이 브라우저에 저장됩니다.";
  const panel = document.querySelector("#assistant-panel");
  const toggle = document.querySelector("#assistant-toggle");
  const messages = document.querySelector("#assistant-messages");
  const status = document.querySelector("#assistant-status");
  const form = document.querySelector("#assistant-form");
  const input = document.querySelector("#assistant-input");
  const submit = form.querySelector("button");
  const scrollBottom = document.querySelector("#assistant-scroll-bottom");
  const updateScrollBottom = () => { scrollBottom.inert = messages.scrollHeight - messages.scrollTop - messages.clientHeight <= 1; };
  messages.addEventListener("scroll", updateScrollBottom);
  scrollBottom.onclick = () => { messages.scrollTop = messages.scrollHeight; updateScrollBottom(); };
  const chatFaq = document.querySelector("#assistant-chat-faq");
  const historyList = document.querySelector("#assistant-history-list");
  const faqs = [
    { tag: "문서 찾기", question: "문서는 어떻게 찾나요?", answer: "상단 검색 버튼을 누르거나 Mac에서는 ⌘ K, Windows에서는 Ctrl K를 눌러 검색할 수 있습니다." },
    { tag: "탭별 검색", question: "탭별 검색이 가능한가요?", answer: "검색창에서 탭 검색 필터를 선택하면 해당 탭의 문서만 검색할 수 있습니다." },
    { tag: "위치 공유", question: "특정 위치를 공유할 수 있나요?", answer: "공유하려는 문서나 섹션으로 이동한 뒤 주소를 복사해 전달하면 됩니다." },
    { tag: "댓글 남기기", question: "댓글은 어떻게 남기나요?", answer: "댓글 기능이 활성화된 문서에서 문장을 선택하거나 문서 블록의 댓글 버튼을 사용하세요." },
    { tag: "검색 결과 없음", question: "검색 결과가 없어요.", answer: "검색어를 짧게 바꾸거나 탭 필터를 해제한 뒤 다시 검색해 보세요." },
  ];
  const historyKey = `doxen-assistant:${location.pathname}`;
  const validHistory = (items) => Array.isArray(items) ? items.filter((item) => item && ["user", "bot"].includes(item.kind) && typeof item.text === "string").slice(-40) : [];
  let conversations = [], currentId = crypto.randomUUID(), history = [];
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) || "null");
    if (Array.isArray(saved?.conversations)) {
      conversations = saved.conversations.filter((chat) => chat && typeof chat.id === "string" && Array.isArray(chat.messages)).slice(-20).map((chat) => ({ id: chat.id, messages: validHistory(chat.messages), ...(Number.isFinite(chat.startedAt) ? { startedAt: chat.startedAt } : {}) }));
      currentId = typeof saved.currentId === "string" ? saved.currentId : currentId;
      history = conversations.find((chat) => chat.id === currentId)?.messages || [];
    } else {
      history = validHistory(JSON.parse(sessionStorage.getItem(historyKey) || "[]"));
      if (history.length) { conversations.push({ id: currentId, messages: history }); localStorage.setItem(historyKey, JSON.stringify({ currentId, conversations })); sessionStorage.removeItem(historyKey); }
    }
  } catch { /* Storage may be disabled or contain invalid data. */ }
  const confirmDialog = document.querySelector("#assistant-confirm");
  let confirmAction;
  const confirmDelete = (title, action) => {
    document.querySelector("#assistant-confirm-title").textContent = title;
    confirmAction = action; confirmDialog.showModal();
    document.querySelector("#assistant-confirm-cancel").focus();
  };
  document.querySelector("#assistant-confirm-cancel").onclick = () => confirmDialog.close();
  document.querySelector("#assistant-confirm-delete").onclick = () => { confirmDialog.close(); confirmAction?.(); };
  const updateHistorySelect = () => {
    historyList.replaceChildren();
    const empty = !conversations.length;
    historyList.hidden = empty;
    document.querySelector("#assistant-history-empty").hidden = !empty;
    document.querySelector(".assistant-history-footer").hidden = empty;
    if (empty) return;
    for (const chat of [...conversations].reverse()) {
      const card = document.createElement("div"); card.className = "assistant-history-card";
      const button = document.createElement("button"); button.type = "button";
      const title = document.createElement("strong"); title.textContent = chat.messages.find((item) => item.kind === "user")?.text || "대화";
      const preview = document.createElement("small"); preview.textContent = [...chat.messages].reverse().find((item) => item.kind === "bot")?.text || "";
      const heading = document.createElement("span"); heading.className = "assistant-history-heading"; heading.append(title);
      if (chat.startedAt) { const date = document.createElement("time"); const d = new Date(chat.startedAt); date.dateTime = d.toISOString(); date.textContent = d.toLocaleDateString("ko-KR", { month: "long", day: "numeric" }); heading.append(date); }
      button.append(heading, preview);
      button.onclick = () => {
        stopWorker(); currentId = chat.id; history = [...chat.messages];
        messages.replaceChildren(welcome(), chatFaq); for (const item of history) message(item.text, item.kind, item.sources);
        clearPending(); status.textContent = ""; input.disabled = false; submit.disabled = false; saveHistory(); renderFaqs(); showView("chat");
      };
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "assistant-history-delete"; remove.setAttribute("aria-label", "이 대화 삭제"); remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
      remove.onclick = () => confirmDelete("이 대화를 삭제할까요?", () => { conversations = conversations.filter((item) => item.id !== chat.id); if (currentId === chat.id) reset(); else saveHistory(); });
      card.append(button, remove); historyList.append(card);
    }
  };
  const saveHistory = () => {
    if (history.length) {
      const startedAt = conversations.find((chat) => chat.id === currentId)?.startedAt || Date.now();
      conversations = conversations.filter((chat) => chat.id !== currentId);
      conversations.push({ id: currentId, startedAt, messages: history.slice(-40) });
      conversations = conversations.slice(-20);
    }
    updateHistorySelect();
    try { localStorage.setItem(historyKey, JSON.stringify({ currentId, conversations })); }
    catch { status.textContent = "브라우저 저장 공간을 사용할 수 없어 새로고침 후 대화가 사라질 수 있습니다."; }
  };
  let worker;
  const stopWorker = () => {
    if (!worker) return;
    const stopped = worker; worker = undefined;
    const timer = setTimeout(() => stopped.terminate(), 1000);
    stopped.onmessage = ({ data }) => { if (data.type === "cancelled") { clearTimeout(timer); stopped.terminate(); } };
    stopped.postMessage({ type: "cancel" });
  };
  const prepareWorker = () => {
    if (worker) return;
    worker = new Worker(new URL("./rag-worker.js", import.meta.url), { type: "module" });
    const activeWorker = worker;
    worker.onmessage = (event) => { if (worker === activeWorker) handleWorkerMessage(event); };
    worker.onerror = () => { if (worker !== activeWorker) return; worker.terminate(); worker = undefined; clearPending(); status.textContent = ""; addMessage("모델을 실행하지 못했습니다. 브라우저를 확인해 주세요.", "bot"); };
    worker.postMessage({ type: "init", site });
  };
  let panelAnimation;
  const open = (value) => {
    const current = !panel.hidden && panelAnimation ? { opacity: getComputedStyle(panel).opacity, transform: getComputedStyle(panel).transform } : null;
    panelAnimation?.cancel();
    panelAnimation = undefined;
    panel.hidden = false;
    panel.inert = !value;
    toggle.setAttribute("aria-expanded", String(value));
    toggle.setAttribute("aria-label", value ? "문서 도우미 닫기" : "문서 도우미 열기");
    if (!value) toggle.focus();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { panel.hidden = !value; return; }
    const shown = { opacity: 1, transform: "translateY(0)" };
    const concealed = { opacity: 0, transform: "translateY(12px)" };
    const animation = panel.animate([current || (value ? concealed : shown), value ? shown : concealed], { duration: 180, easing: "ease-out" });
    panelAnimation = animation;
    animation.onfinish = () => { if (!value) panel.hidden = true; panelAnimation = undefined; };
  };
  toggle.onclick = () => open(toggle.getAttribute("aria-expanded") !== "true");
  document.querySelectorAll("#assistant-close, .assistant-close").forEach((button) => { button.onclick = () => open(false); });
  const showView = (view) => {
    for (const name of ["help", "chat", "history"]) document.querySelector(`#assistant-${name === "history" ? "history-view" : name}`).hidden = name !== view;
    document.querySelector("#assistant-help-tab").setAttribute("aria-current", view === "help" ? "page" : "false");
    document.querySelector("#assistant-chat-tab").setAttribute("aria-current", view !== "help" ? "page" : "false");
    if (view === "chat") input.focus();
  };
  document.querySelector("#assistant-question-card").onclick = document.querySelector("#assistant-start").onclick = document.querySelector("#assistant-chat-tab").onclick = () => showView("chat");
  document.querySelector("#assistant-help-tab").onclick = () => showView("help");
  document.querySelector("#assistant-history-open").onclick = () => showView("history");
  document.querySelector("#assistant-history-back").onclick = () => showView("chat");
  const reset = () => {
    stopWorker();
    history = []; currentId = crypto.randomUUID(); saveHistory();
    messages.replaceChildren(welcome(), chatFaq); clearPending(); status.textContent = ""; input.disabled = false; submit.disabled = false; renderFaqs(); updateScrollBottom();
  };
  document.querySelector("#assistant-reset").onclick = () => { reset(); showView("chat"); };
  document.querySelector("#assistant-clear").onclick = () => { if (conversations.length) confirmDelete("이전 대화를 모두 삭제할까요?", () => { conversations = []; reset(); }); };
  const welcomeTemplate = messages.querySelector(".assistant-welcome").cloneNode(true);
  const welcome = () => welcomeTemplate.cloneNode(true);
  const renderFaqs = () => {
    for (const [selector, short] of [["#assistant-help-faq", true], ["#assistant-chat-faq", false]]) {
      const container = document.querySelector(selector); container.replaceChildren();
      for (const faq of faqs) {
        if (!short && history.some((item) => item.kind === "user" && item.text === faq.question)) continue;
        const button = document.createElement("button"); button.type = "button"; button.textContent = short ? faq.tag : faq.question;
        button.onclick = () => {
          if (input.disabled) return;
          showView("chat");
          if (short && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
            document.querySelector("#assistant-chat").animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "translateY(0)" }], { duration: 200, easing: "ease-out" });
          }
          addMessage(faq.question, "user"); addMessage(faq.answer, "bot"); renderFaqs();
        };
        container.append(button);
      }
    }
  };
  const message = (text, kind, sources = []) => {
    const element = document.createElement("div");
    element.className = `assistant-message ${kind}`;
    element.textContent = text;
    if (Array.isArray(sources) && sources.length) {
      const list = document.createElement("div"); list.className = "assistant-sources";
      sources.forEach((source, index) => {
        if (!source || typeof source.href !== "string" || !source.href.startsWith("#/") || typeof source.text !== "string") return;
        const a = document.createElement("a"); a.href = source.href;
        a.textContent = `[${source.number || index + 1}] ${String(source.title || "")} > ${String(source.heading || "")}${source.documentType ? ` · ${source.documentType}` : ""}${source.modified ? ` · 수정 ${source.modified.slice(0, 10)}` : ""}`;
        const excerpt = document.createElement("small"); excerpt.textContent = Array.isArray(source.evidence) ? source.evidence.join(" … ") : source.text.slice(0, 180);
        list.append(a, excerpt);
      });
      element.append(list);
    }
    messages.insertBefore(element, chatFaq);
    messages.scrollTop = messages.scrollHeight;
    return element;
  };
  for (const item of history) message(item.text, item.kind, item.sources);
  updateHistorySelect();
  renderFaqs();
  const addMessage = (text, kind, sources = []) => {
    message(text, kind, sources).classList.add("assistant-message-new");
    history.push({ text, kind, ...(sources.length ? { sources: sources.map((source) => ({
      title: source.title, heading: source.heading, href: source.href, number: source.number, evidence: source.evidence, documentType: source.documentType, modified: source.modified, text: source.text.slice(0, 180),
    })) } : {}) });
    history = history.slice(-40);
    saveHistory();
    renderFaqs();
  };
  const clearPending = () => {
    messages.querySelector(".assistant-pending")?.remove();
    input.placeholder = "궁금한 내용을 입력하세요";
    input.disabled = false; submit.disabled = false; submit.type = "submit";
    submit.setAttribute("aria-label", "보내기");
    submit.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
    chatFaq.hidden = false;
  };
  const showPending = (phase, done, total) => {
    let pending = messages.querySelector(".assistant-pending");
    if (!pending) {
      pending = document.createElement("div"); pending.className = "assistant-pending assistant-message-new";
      pending.setAttribute("role", "status"); messages.insertBefore(pending, chatFaq);
    }
    if (phase === "preparing") {
      const measurable = Number.isFinite(done) && Number.isFinite(total) && total > 0;
      const percent = measurable ? Math.min(100, Math.max(0, Math.floor(done * 100 / total))) : 0;
      pending.innerHTML = '<strong>문서를 읽고 있어요</strong><div class="assistant-progress"><span></span></div><div class="assistant-progress-label"></div><small>준비가 끝나면 바로 답할게요.</small>';
      const bar = pending.querySelector(".assistant-progress");
      bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", "문서 인덱스 준비");
      if (measurable) { bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); bar.setAttribute("aria-valuenow", String(percent)); }
      else bar.classList.add("indeterminate");
      pending.querySelector(".assistant-progress span").style.width = measurable ? `${percent}%` : "";
      pending.querySelector(".assistant-progress-label").textContent = measurable ? `문서 조각 ${done} / ${total}개 · ${percent}%` : "문서 인덱스를 불러오고 있어요.";
    } else {
      pending.innerHTML = '<span class="assistant-typing" aria-hidden="true"><i></i><i></i><i></i></span><span class="assistant-sr-only">답변을 작성하고 있어요.</span>';
    }
    messages.scrollTop = messages.scrollHeight;
  };
  function handleWorkerMessage({ data }) {
      if (data.type === "status") { if (data.phase) showPending(data.phase, data.done, data.total); return; }
      clearPending();
      status.textContent = [data.refreshed ? "문서가 변경되어 최신 내용으로 답변했습니다. 화면의 문서도 보려면 새로고침해 주세요." : "", data.semanticError ? "의미 검색 모델을 사용할 수 없어 키워드 검색을 사용했습니다." : ""].filter(Boolean).join(" ");
      if (data.type === "error") addMessage(data.message, "bot");
      if (data.type === "result") {
        addMessage(data.answer, "bot", data.sources);
      }
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question || input.disabled) return;
    addMessage(question, "user"); input.value = ""; input.disabled = true; chatFaq.hidden = true;
    submit.type = "button"; submit.setAttribute("aria-label", "답변 생성 중지");
    submit.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1" fill="currentColor" stroke="none"/></svg>';
    input.placeholder = "답변을 준비하고 있어요..."; status.textContent = "";
    showPending(worker ? "answering" : "preparing");
    prepareWorker();
    worker.postMessage({ type: "ask", question });
  };
  submit.onclick = () => {
    if (submit.type !== "button") return;
    stopWorker(); clearPending(); status.textContent = ""; input.focus();
  };
}
