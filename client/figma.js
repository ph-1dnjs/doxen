let cleanup = null;

const FIGMA_LOGO_SVG =
  '<svg width="15" height="15" viewBox="0 0 38 57" fill="none" aria-hidden="true"><path d="M19 28.5A9.5 9.5 0 1 1 28.5 19 9.5 9.5 0 0 1 19 28.5Z" fill="#1ABCFE"/><path d="M9.5 47.5A9.5 9.5 0 0 1 19 38v9.5a9.5 9.5 0 0 1-9.5 0Z" fill="#0ACF83"/><path d="M19 0v19h9.5a9.5 9.5 0 1 0 0-19H19Z" fill="#FF7262"/><path d="M0 9.5A9.5 9.5 0 0 0 9.5 19H19V0H9.5A9.5 9.5 0 0 0 0 9.5Z" fill="#F24E1E"/><path d="M0 28.5A9.5 9.5 0 0 0 9.5 38H19V19H9.5A9.5 9.5 0 0 0 0 28.5Z" fill="#A259FF"/></svg>';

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

  function openExpandedDialog(startIndex) {
    if (activeDialog) activeDialog.close();
    const startPos = Math.max(
      0,
      items.findIndex((item) => item.index === startIndex),
    );
    const initial = items[startPos];
    if (!initial) return;

    const dialog = document.createElement("dialog");
    dialog.className = "figma-dialog";
    dialog.setAttribute("aria-label", `${initial.title} 크게 보기`);

    const dialogController = new AbortController();
    const dialogSignal = dialogController.signal;

    const toolbar = document.createElement("div");
    toolbar.className = "figma-dialog-toolbar";

    const heading = document.createElement("strong");
    heading.textContent = initial.title;

    const actions = document.createElement("div");
    actions.className = "figma-dialog-actions";

    const openLink = document.createElement("a");
    openLink.className = "figma-dialog-link";
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.textContent = "Figma에서 열기 ↗";

    const body = document.createElement("div");
    body.className = "figma-dialog-body";

    const liveStage = document.createElement("div");
    liveStage.className = "figma-dialog-live-stage";
    const liveLoading = document.createElement("div");
    liveLoading.className = "figma-loading";
    liveLoading.textContent = "Figma 화면을 불러오는 중...";
    const iframe = document.createElement("iframe");
    iframe.className = "figma-dialog-iframe";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.addEventListener(
      "load",
      () => {
        if (iframe.src && iframe.src !== "about:blank") {
          liveLoading.hidden = true;
        }
      },
      { signal: dialogSignal },
    );
    liveStage.append(liveLoading, iframe);
    body.append(liveStage);

    let pos = startPos;
    let loadedUrl = "";
    let prevBtn;
    let nextBtn;
    let counter;

    function syncModal() {
      const target = items[pos];
      if (!target || !isSafeEmbedUrl(target.embedUrl)) return;

      heading.textContent = target.title;
      iframe.title = `${target.title} — Figma`;

      if (isSafeOpenUrl(target.url)) {
        openLink.href = target.url;
        openLink.hidden = false;
      } else {
        openLink.hidden = true;
      }

      if (loadedUrl !== target.embedUrl) {
        liveLoading.hidden = false;
        loadedUrl = target.embedUrl;
        iframe.src = target.embedUrl;
      }

      if (counter) counter.textContent = `${pos + 1} / ${items.length}`;
      if (prevBtn) prevBtn.disabled = pos <= 0;
      if (nextBtn) nextBtn.disabled = pos >= items.length - 1;
    }

    if (items.length > 1) {
      prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.textContent = "← 이전";
      prevBtn.onclick = () => {
        if (pos > 0) {
          pos--;
          syncModal();
        }
      };

      counter = document.createElement("span");
      counter.className = "figma-dialog-counter";

      nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.textContent = "다음 →";
      nextBtn.onclick = () => {
        if (pos < items.length - 1) {
          pos++;
          syncModal();
        }
      };

      actions.append(prevBtn, counter, nextBtn);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "닫기";
    closeBtn.onclick = () => dialog.close();

    actions.append(openLink, closeBtn);
    toolbar.append(heading, actions);
    dialog.append(toolbar, body);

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
    syncModal();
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

    const foot = document.createElement("div");
    foot.className = "figma-card-foot";
    foot.textContent = "비공개 파일은 Figma 로그인 후 ↻ 새로고침하세요.";

    body.append(liveWrap);
    card.append(head, body, foot);
    return card;
  }

  // Group .figma-ref placeholders by section anchor, leave <main> clean on desktop,
  // and place all cards in Column 3 (#figma-rail inside <aside class="toc">).
  const groups = [];
  const groupsByAnchor = new Map();
  const refNodes = [...article.querySelectorAll(".figma-ref[data-figma-index]")];

  function scheduleLayout() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      layoutRail();
    });
  }

  function layoutRail() {
    if (window.innerWidth < 1200 || document.body.classList.contains("is-wide-view")) {
      rail.style.minHeight = "";
      return;
    }
    const railTop = rail.getBoundingClientRect().top;
    let cursor = 0;
    for (const group of groups) {
      const target = group.anchorEl;
      const desired = target && target.isConnected
        ? Math.max(0, Math.round(target.getBoundingClientRect().top - railTop))
        : cursor;
      const top = Math.max(cursor, desired);
      group.el.style.top = `${top}px`;
      cursor = top + group.el.offsetHeight + 20;
    }
    rail.style.minHeight = `${cursor}px`;
  }

  for (const refNode of refNodes) {
    const idx = Number(refNode.dataset.figmaIndex);
    const item = byIndex.get(idx);
    if (!item) {
      refNode.remove();
      continue;
    }

    const anchorEl = findHeadingForRef(refNode, article, item.anchor);
    const inlineWrap = document.createElement("div");
    inlineWrap.className = "figma-inline-fallback";
    inlineWrap.append(createFigmaCard(item));
    refNode.replaceWith(inlineWrap);

    let group = groupsByAnchor.get(anchorEl);
    if (!group) {
      const el = document.createElement("div");
      el.className = "figma-rail-group";
      group = { anchorEl, el };
      groups.push(group);
      groupsByAnchor.set(anchorEl, group);
      rail.append(el);
    }
    group.el.append(createFigmaCard(item));
  }

  document.body.classList.add("has-figma");
  tocAside.hidden = false;
  if (tocBox) tocBox.hidden = !tocNav?.children.length;
  rail.hidden = false;

  const resizeObserver =
    "ResizeObserver" in window ? new ResizeObserver(scheduleLayout) : null;
  resizeObserver?.observe(article);
  resizeObserver?.observe(rail);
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
