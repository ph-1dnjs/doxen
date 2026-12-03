let cleanup = null;

const FIGMA_LOGO_SVG =
  '<svg width="15" height="15" viewBox="0 0 38 57" fill="none" aria-hidden="true"><path d="M19 28.5A9.5 9.5 0 1 1 28.5 19 9.5 9.5 0 0 1 19 28.5Z" fill="#1ABCFE"/><path d="M9.5 47.5A9.5 9.5 0 0 1 19 38v9.5a9.5 9.5 0 0 1-9.5 0Z" fill="#0ACF83"/><path d="M19 0v19h9.5a9.5 9.5 0 1 0 0-19H19Z" fill="#FF7262"/><path d="M0 9.5A9.5 9.5 0 0 0 9.5 19H19V0H9.5A9.5 9.5 0 0 0 0 9.5Z" fill="#F24E1E"/><path d="M0 28.5A9.5 9.5 0 0 0 9.5 38H19V19H9.5A9.5 9.5 0 0 0 0 28.5Z" fill="#A259FF"/></svg>';

const FIGMA_MONO_SVG =
  '<svg width="12" height="12" viewBox="0 0 38 57" fill="currentColor" aria-hidden="true"><path d="M19 28.5a9.5 9.5 0 1 1 19 0 9.5 9.5 0 0 1-19 0Z"/><path d="M0 47.5A9.5 9.5 0 0 1 9.5 38H19v9.5a9.5 9.5 0 1 1-19 0Z"/><path d="M19 0v19h9.5a9.5 9.5 0 1 0 0-19H19Z"/><path d="M0 9.5A9.5 9.5 0 0 0 9.5 19H19V0H9.5A9.5 9.5 0 0 0 0 9.5Z"/><path d="M0 28.5A9.5 9.5 0 0 0 9.5 38H19V19H9.5A9.5 9.5 0 0 0 0 28.5Z"/></svg>';
const stroke = (paths) =>
  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICON_EXTERNAL = stroke('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>');
const ICON_CLOSE = stroke('<path d="M6 6l12 12M18 6L6 18"/>');
const ICON_PREV = stroke('<path d="M15 6l-6 6 6 6"/>');
const ICON_NEXT = stroke('<path d="M9 6l6 6-6 6"/>');

function isSafeEmbedUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    return parsed.protocol === "https:" && parsed.hostname === "embed.figma.com";
  } catch {
    return false;
  }
}

function isSafeOpenUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "www.figma.com" || parsed.hostname === "figma.com")
    );
  } catch {
    return false;
  }
}

function findHeadingForRef(refNode, article, anchorId) {
  if (anchorId) {
    const byId = [...article.querySelectorAll("h1, h2, h3, h4, h5, h6")].find(
      (node) => node.id === anchorId,
    );
    if (byId) return byId;
  }
  let cur = refNode.previousElementSibling;
  while (cur) {
    if (/^H[1-6]$/.test(cur.tagName)) return cur;
    cur = cur.previousElementSibling;
  }
  return refNode;
}

export function unmountFigmaPanel() {
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
  document.body.classList.remove("has-figma");
  const rail = document.querySelector("#figma-rail");
  if (rail) {
    rail.replaceChildren();
    rail.style.minHeight = "";
    rail.style.left = "";
    rail.style.width = "";
    rail.hidden = true;
  }
  const tocBox = document.querySelector(".toc-box");
  if (tocBox) tocBox.hidden = false;
}

export function mountFigmaPanel(doc, article) {
  unmountFigmaPanel();
  const items = Array.isArray(doc?.figma)
    ? doc.figma.filter((item) => isSafeEmbedUrl(item?.embedUrl))
    : [];
  if (!items.length) return false;

  const tocAside = document.querySelector(".toc");
  const tocBox = document.querySelector(".toc-box");
  const tocNav = document.querySelector("#toc");
  const rail = document.querySelector("#figma-rail");
  if (!tocAside || !rail) return false;

  const byIndex = new Map(items.map((item) => [item.index, item]));
  const controller = new AbortController();
  const { signal } = controller;
  let activeDialog = null;
  let rafId = 0;

  // Lazily load Figma iframes as cards approach the viewport so multi-screen docs stay responsive.
  const lazyLoadCallbacks = new WeakMap();
  const lazyObserver =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const load = lazyLoadCallbacks.get(entry.target);
              if (load) {
                lazyLoadCallbacks.delete(entry.target);
                lazyObserver.unobserve(entry.target);
                load();
              }
            }
          },
          { rootMargin: "320px 0px" },
        )
      : null;

  function headingLabel(heading) {
    return heading?.textContent.trim() || "";
  }

  function openExpandedDialog(startIndex) {
    if (activeDialog) activeDialog.close();
    let pos = Math.max(
      0,
      items.findIndex((item) => item.index === startIndex),
    );
    if (!items[pos]) return;

    const dialog = document.createElement("dialog");
    dialog.className = "figma-dialog";
    const dialogController = new AbortController();
    const dialogSignal = dialogController.signal;

    const toolbar = document.createElement("div");
    toolbar.className = "figma-dialog-toolbar";
    const titleWrap = document.createElement("div");
    titleWrap.className = "figma-dialog-title";
    const logo = document.createElement("span");
    logo.className = "figma-logo";
    logo.innerHTML = FIGMA_MONO_SVG;
    const heading = document.createElement("strong");
    const counter = document.createElement("span");
    counter.className = "figma-dialog-counter";
    titleWrap.append(logo, heading, counter);

    const actions = document.createElement("div");
    actions.className = "figma-dialog-actions";
    const openLink = document.createElement("a");
    openLink.className = "figma-dialog-icon";
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.title = "Figma에서 열기";
    openLink.setAttribute("aria-label", "Figma에서 열기");
    openLink.innerHTML = ICON_EXTERNAL;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "figma-dialog-icon";
    closeBtn.title = "닫기";
    closeBtn.setAttribute("aria-label", "닫기");
    closeBtn.innerHTML = ICON_CLOSE;
    closeBtn.onclick = () => dialog.close();
    actions.append(openLink, closeBtn);
    toolbar.append(titleWrap, actions);

    const stage = document.createElement("div");
    stage.className = "figma-dialog-stage";
    const loading = document.createElement("div");
    loading.className = "figma-loading";
    loading.textContent = "Figma 화면을 불러오는 중...";
    const iframe = document.createElement("iframe");
    iframe.className = "figma-dialog-iframe";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.addEventListener(
      "load",
      () => {
        if (iframe.src && iframe.src !== "about:blank") loading.hidden = true;
      },
      { signal: dialogSignal },
    );
    const navButton = (label, icon, step) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `figma-dialog-nav figma-dialog-${step < 0 ? "prev" : "next"}`;
      button.setAttribute("aria-label", label);
      button.title = label;
      button.innerHTML = icon;
      button.onclick = () => {
        const next = pos + step;
        if (next < 0 || next >= items.length) return;
        pos = next;
        sync();
      };
      return button;
    };
    const prevBtn = navButton("이전 디자인", ICON_PREV, -1);
    const nextBtn = navButton("다음 디자인", ICON_NEXT, 1);
    stage.append(loading, iframe);
    if (items.length > 1) stage.append(prevBtn, nextBtn);

    const foot = document.createElement("div");
    foot.className = "figma-dialog-foot";
    const footLabel = document.createElement("span");
    footLabel.textContent = "연결된 섹션";
    const sectionLink = document.createElement("button");
    sectionLink.type = "button";
    sectionLink.className = "figma-dialog-section";
    foot.append(footLabel, sectionLink);

    let loadedUrl = "";
    function sync() {
      const target = items[pos];
      if (!target) return;
      heading.textContent = target.title;
      dialog.setAttribute("aria-label", `${target.title} 크게 보기`);
      iframe.title = `${target.title} — Figma`;
      counter.textContent = items.length > 1 ? `${pos + 1} / ${items.length}` : "";
      openLink.hidden = !isSafeOpenUrl(target.url);
      if (!openLink.hidden) openLink.href = target.url;
      if (loadedUrl !== target.embedUrl) {
        loading.hidden = false;
        loadedUrl = target.embedUrl;
        iframe.src = target.embedUrl;
      }
      prevBtn.disabled = pos <= 0;
      nextBtn.disabled = pos >= items.length - 1;
      const section = entryByIndex.get(target.index)?.heading;
      foot.hidden = !section;
      sectionLink.textContent = `${headingLabel(section)} ›`;
      sectionLink.onclick = () => {
        dialog.close();
        section?.scrollIntoView({ block: "start" });
      };
    }

    dialog.append(toolbar, stage, foot);
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") prevBtn.click();
      else if (event.key === "ArrowRight") nextBtn.click();
    }, { signal: dialogSignal });
    dialog.addEventListener("close", () => {
      dialogController.abort();
      dialog.remove();
      if (activeDialog === dialog) activeDialog = null;
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });

    document.body.append(dialog);
    activeDialog = dialog;
    dialog.showModal();
    sync();
  }

  function createFigmaCard(item) {
    let iframeEl = null;

    const card = document.createElement("div");
    card.className = "figma-card";
    card.dataset.figmaCard = String(item.index);

    const head = document.createElement("div");
    head.className = "figma-card-head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "figma-card-title-wrap";
    const logo = document.createElement("span");
    logo.className = "figma-logo";
    logo.innerHTML = FIGMA_LOGO_SVG;
    const title = document.createElement("strong");
    title.className = "figma-card-title";
    title.textContent = item.title;
    title.title = item.title;
    titleWrap.append(logo, title);

    const actions = document.createElement("div");
    actions.className = "figma-card-actions";

    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.className = "figma-card-btn";
    reloadBtn.setAttribute("aria-label", `${item.title} 새로고침`);
    reloadBtn.title = "새로고침";
    reloadBtn.textContent = "↻";

    const expandBtn = document.createElement("button");
    expandBtn.type = "button";
    expandBtn.className = "figma-card-btn";
    expandBtn.setAttribute("aria-label", `${item.title} 크게 보기`);
    expandBtn.title = "크게 보기";
    expandBtn.textContent = "⤢";
    expandBtn.addEventListener(
      "click",
      () => openExpandedDialog(item.index),
      { signal },
    );

    actions.append(reloadBtn, expandBtn);

    if (isSafeOpenUrl(item.url)) {
      const openLink = document.createElement("a");
      openLink.className = "figma-card-link";
      openLink.href = item.url;
      openLink.target = "_blank";
      openLink.rel = "noopener noreferrer";
      openLink.setAttribute("aria-label", `${item.title} Figma에서 열기`);
      openLink.title = "Figma에서 열기";
      openLink.textContent = "↗";
      actions.append(openLink);
    }

    head.append(titleWrap, actions);

    const body = document.createElement("div");
    body.className = "figma-card-body";

    const liveWrap = document.createElement("div");
    liveWrap.className = "figma-card-live-wrap";
    const loading = document.createElement("div");
    loading.className = "figma-loading";
    loading.textContent = "Figma 화면을 불러오는 중...";
    liveWrap.append(loading);

    function mountIframe(forceReload = false) {
      if (iframeEl && forceReload) {
        loading.hidden = false;
        iframeEl.src = "about:blank";
        requestAnimationFrame(() => {
          if (!signal.aborted && iframeEl) iframeEl.src = item.embedUrl;
        });
        return;
      }
      if (iframeEl) return;
      iframeEl = document.createElement("iframe");
      iframeEl.className = "figma-iframe";
      iframeEl.title = `${item.title} — Figma`;
      iframeEl.allowFullscreen = true;
      iframeEl.loading = "lazy";
      iframeEl.referrerPolicy = "strict-origin-when-cross-origin";
      iframeEl.addEventListener(
        "load",
        () => {
          if (iframeEl.src && iframeEl.src !== "about:blank") {
            loading.hidden = true;
          }
        },
        { signal },
      );
      iframeEl.src = item.embedUrl;
      liveWrap.append(iframeEl);
    }

    reloadBtn.addEventListener(
      "click",
      () => mountIframe(true),
      { signal },
    );

    if (lazyObserver) {
      lazyLoadCallbacks.set(liveWrap, () => mountIframe(false));
      lazyObserver.observe(liveWrap);
    } else {
      mountIframe(false);
    }

    body.append(liveWrap);
    card.append(head, body);
    return card;
  }

  // 카드는 댓글처럼 연결된 섹션 높이에 두고, 섹션이 위로 지나가면 목차 바로 아래에 붙는다.
  // 다음 디자인의 섹션까지 지나가면 앞 카드는 목차 뒤로 사라지고, 겹치는 카드는 아래로 밀어 쌓는다.
  const entries = [];
  const entryByIndex = new Map();
  for (const refNode of [...article.querySelectorAll(".figma-ref[data-figma-index]")]) {
    const item = byIndex.get(Number(refNode.dataset.figmaIndex));
    if (!item) {
      refNode.remove();
      continue;
    }
    const heading = findHeadingForRef(refNode, article, item.anchor);
    const inlineWrap = document.createElement("div");
    inlineWrap.className = "figma-inline-fallback";
    inlineWrap.append(createFigmaCard(item));
    refNode.replaceWith(inlineWrap);
    const card = document.createElement("div");
    card.className = "figma-rail-slot";
    card.append(createFigmaCard(item));
    rail.append(card);
    const entry = { item, heading, card };
    entries.push(entry);
    entryByIndex.set(item.index, entry);
  }

  function railMode() {
    // 화면 너비 맞추기여도 오른쪽 목차 열이 보이면(공간이 있으면) 오른쪽에 둔다.
    return window.innerWidth >= 1200 && !document.body.classList.contains("is-wide-collapsed");
  }

  function layout() {
    const headerBottom = document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0;
    if (!railMode()) return;

    const column = tocAside.getBoundingClientRect();
    rail.style.left = `${column.left}px`;
    // 목차 열부터 화면 오른쪽 여백까지 쓰되 224~520px 사이로 둔다.
    rail.style.width = `${Math.round(Math.min(520, Math.max(column.width, window.innerWidth - column.left - 32)))}px`;
    const tocBottom = tocBox && !tocBox.hidden
      ? tocBox.getBoundingClientRect().bottom + 16
      : headerBottom + 24;
    // 문서 끝 섹션은 제목이 목차 아래까지 올라오지 못하므로, 끝까지 스크롤했을 때
    // 카드가 화면 안에 다 들어오도록 그만큼 미리 끌어올린다.
    const viewLimit = window.innerHeight - 16;
    const remaining = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight - window.scrollY,
    );
    const heights = entries.map((entry) => entry.card.offsetHeight);
    const lift = entries.map((entry, index) => {
      const top = entry.heading.getBoundingClientRect().top;
      return Math.max(0, Math.min(top - remaining - tocBottom, top - remaining + heights[index] - viewLimit));
    });
    const tops = entries.map((entry, index) => entry.heading.getBoundingClientRect().top - lift[index]);
    let current = -1;
    tops.forEach((top, index) => {
      if (top <= tocBottom) current = index;
    });
    const ys = [];
    const behind = entries.map((_, index) => index < current);
    let prevBottom = -Infinity;
    entries.forEach((_, index) => {
      if (behind[index]) {
        ys[index] = tocBottom - heights[index] - 12;
        return;
      }
      ys[index] = Math.max(tops[index], tocBottom, prevBottom + 12);
      prevBottom = ys[index] + heights[index];
    });
    // 끌어올린 끝 카드가 화면 밖으로 밀리면 위로 당기고, 겹치는 앞 카드는 목차 뒤로 보낸다.
    let floor = viewLimit;
    for (let index = entries.length - 1; index >= 0; index--) {
      // 제자리(끌어올린 위치)가 아직 화면 아래면 건드리지 않는다.
      if (behind[index] || !lift[index] || tops[index] + heights[index] > floor) continue;
      if (ys[index] + heights[index] > floor) ys[index] = Math.max(tocBottom, floor - heights[index]);
      floor = ys[index] - 12;
      for (let prev = index - 1; prev >= 0; prev--) {
        if (!behind[prev] && !lift[prev] && ys[prev] + heights[prev] > floor) {
          behind[prev] = true;
          ys[prev] = tocBottom - heights[prev] - 12;
        }
      }
    }
    entries.forEach((entry, index) => {
      entry.card.style.transform = `translateY(${Math.round(ys[index])}px)`;
      entry.card.classList.toggle("is-behind", behind[index]);
    });
  }

  function scheduleLayout() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      layout();
    });
  }

  document.body.classList.add("has-figma");
  tocAside.hidden = false;
  if (tocBox) tocBox.hidden = !tocNav?.querySelector(":scope > a");
  rail.hidden = false;

  const resizeObserver =
    "ResizeObserver" in window ? new ResizeObserver(scheduleLayout) : null;
  resizeObserver?.observe(article);
  if (tocBox) resizeObserver?.observe(tocBox);
  window.addEventListener("scroll", scheduleLayout, { passive: true, signal });
  window.addEventListener("resize", scheduleLayout, { signal });
  scheduleLayout();

  cleanup = () => {
    controller.abort();
    lazyObserver?.disconnect();
    resizeObserver?.disconnect();
    if (rafId) cancelAnimationFrame(rafId);
    if (activeDialog) {
      activeDialog.close();
      activeDialog = null;
    }
  };

  return true;
}
