const SVG_NS = "http://www.w3.org/2000/svg";
const BASE_X = 1;
const INDENT = 8;
const PAD_Y = 6;
const EDGE = 24;

export function buildTocPath(items) {
  if (!Array.isArray(items) || !items.length) {
    return { d: "", width: 0, height: 0 };
  }

  const xs = items.map(
    (item) => BASE_X + Math.max(0, Number(item.depth) || 0) * INDENT,
  );
  const commands = [`M ${xs[0]} ${items[0].top}`];
  for (let i = 1; i < items.length; i++) {
    if (xs[i] === xs[i - 1]) continue;
    // 항목 경계를 가운데 두고 45°로 꺾는다.
    const half = Math.abs(xs[i] - xs[i - 1]) / 2;
    const y = items[i].top;
    commands.push(`L ${xs[i - 1]} ${y - half}`, `L ${xs[i]} ${y + half}`);
  }
  const { bottom } = items.at(-1);
  commands.push(`L ${xs.at(-1)} ${bottom}`);

  return {
    d: commands.join(" "),
    width: Math.max(...xs) + 1,
    height: Math.ceil(bottom),
  };
}

// 화면에 보이는 제목 모두. 하나도 없으면 마지막으로 지나간 제목.
export function computeActiveIndices(headingTops, { viewTop, viewBottom }) {
  const visible = [];
  let passed = -1;
  headingTops.forEach((top, i) => {
    if (top < viewTop) passed = i;
    else if (top <= viewBottom) visible.push(i);
  });
  if (visible.length) return visible;
  return passed >= 0 ? [passed] : [];
}

// 활성 구간의 위/아래 끝이 인접한 비활성 대각선 꺾임(45°)으로 삐져나오지 않도록 클립 범위를 계산한다.
export function computeActiveClipRange(measured, startIndex, endIndex, totalHeight) {
  const first = measured[startIndex];
  const last = measured[endIndex];
  if (!first || !last) return { top: 0, bottom: 0 };

  const prev = startIndex > 0 ? measured[startIndex - 1] : null;
  const next = endIndex < measured.length - 1 ? measured[endIndex + 1] : null;

  const halfPrev = prev
    ? (Math.abs((Number(first.depth) || 0) - (Number(prev.depth) || 0)) * INDENT) / 2
    : 0;
  const halfNext = next
    ? (Math.abs((Number(next.depth) || 0) - (Number(last.depth) || 0)) * INDENT) / 2
    : 0;

  const padTop = startIndex === 0 ? 0 : Math.max(PAD_Y, halfPrev);
  const padBottom = endIndex === measured.length - 1 ? 0 : Math.max(PAD_Y, halfNext);

  let top = first.top + padTop;
  let bottom = last.bottom - padBottom;
  if (bottom <= top) {
    top = first.top;
    bottom = last.bottom;
  }
  top = Math.max(0, Math.min(totalHeight, top));
  bottom = Math.max(top, Math.min(totalHeight, bottom));
  return { top, bottom };
}

let cleanup = null;
let navCleanup = null;
let lastTocState = null;
let lastNavState = null;

function createLineSvg(className) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", `toc-line-svg ${className}`);
  svg.setAttribute("aria-hidden", "true");
  // 그리기 전 SVG 기본 높이(150px)가 목차의 스크롤 높이를 늘리지 않게 한다.
  svg.setAttribute("height", "0");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke-linecap", "square");
  path.setAttribute("stroke-linejoin", "miter");
  svg.append(path);
  return { svg, path };
}

export function unmountTocIndicator() {
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
}

export function unmountNavIndicator() {
  if (navCleanup) {
    navCleanup();
    navCleanup = null;
  }
}

export function mountTocIndicator(tocEl, articleEl, { docId = "" } = {}) {
  unmountTocIndicator();
  if (!tocEl || !articleEl) return false;

  const links = [...tocEl.querySelectorAll(":scope > a")];
  if (!links.length) return false;

  const headingsById = new Map(
    [...articleEl.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((h) => [
      h.id,
      h,
    ]),
  );
  const targets = links.map((link) => headingsById.get(link.dataset.tocAnchor) || null);

  const track = createLineSvg("toc-line-track");
  const active = createLineSvg("toc-line-active");
  tocEl.prepend(track.svg, active.svg);

  const reduceMotion = () =>
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

  let totalHeight = 0;
  let measuredItems = [];
  let rafDraw = 0;
  let rafScroll = 0;
  let activeKey = "";
  let initialized = false;

  function drawPath() {
    measuredItems = links.map((link) => ({
      depth: Number(link.dataset.tocDepth) || 0,
      top: link.offsetTop,
      bottom: link.offsetTop + link.offsetHeight,
    }));
    const { d, width, height } = buildTocPath(measuredItems);
    totalHeight = height;

    for (const layer of [track, active]) {
      layer.svg.setAttribute("width", String(width));
      layer.svg.setAttribute("height", String(totalHeight));
      layer.svg.setAttribute("viewBox", `0 0 ${width} ${totalHeight}`);
      layer.path.setAttribute("d", d);
    }
    updateActive();
  }

  function updateActive() {
    if (!totalHeight) return;
    const header = document.querySelector(".site-header");
    const headerBottom = header ? header.getBoundingClientRect().bottom : 112;
    const tops = targets.map((node, index) => {
      if (node && node.isConnected) return node.getBoundingClientRect().top;
      return index === 0 ? 0 : Infinity;
    });

    const indices = computeActiveIndices(tops, {
      viewTop: headerBottom,
      viewBottom: window.innerHeight,
    });
    const activeSet = new Set(indices);

    links.forEach((link, idx) => {
      const isCurrent = activeSet.has(idx);
      link.classList.toggle("is-active", isCurrent);
      if (isCurrent) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });

    if (!indices.length) {
      active.svg.style.opacity = "0";
      initialized = true;
      return;
    }

    // 첫 항목 위와 마지막 항목 아래에는 여백이 없다(style.css).
    // 인접한 비활성 항목과 깊이가 크게 다르면 45° 대각선 꺾임 시작 전까지만 강조한다.
    const { top, bottom } = computeActiveClipRange(
      measuredItems,
      indices[0],
      indices.at(-1),
      totalHeight,
    );
    const nextClip = `inset(${top}px 0px ${Math.max(0, totalHeight - bottom)}px 0px)`;

    if (!initialized) {
      if (
        !reduceMotion() &&
        docId &&
        lastTocState &&
        lastTocState.docId === docId
      ) {
        const prevTop = Math.max(0, Math.min(totalHeight, lastTocState.top));
        const prevBottom = Math.max(prevTop, Math.min(totalHeight, lastTocState.bottom));
        active.svg.style.transition = "none";
        active.svg.style.opacity = "1";
        active.svg.style.clipPath = `inset(${prevTop}px 0px ${Math.max(0, totalHeight - prevBottom)}px 0px)`;
        active.svg.getBoundingClientRect();
        active.svg.style.transition = "";
      } else {
        active.svg.style.transition = "none";
        active.svg.style.opacity = "1";
        active.svg.style.clipPath = nextClip;
        active.svg.getBoundingClientRect();
        active.svg.style.transition = "";
        lastTocState = { docId, top, bottom };
        initialized = true;
        activeKey = indices.join();
        return;
      }
      initialized = true;
    }

    active.svg.style.opacity = "1";
    active.svg.style.clipPath = nextClip;
    lastTocState = { docId, top, bottom };

    // 강조 구간이 바뀌었을 때만 목차를 따라 스크롤한다(직접 스크롤한 위치를 건드리지 않게).
    const key = indices.join();
    if (key === activeKey) return;
    activeKey = key;
    if (bottom + EDGE > tocEl.scrollTop + tocEl.clientHeight) {
      tocEl.scrollTop = bottom + EDGE - tocEl.clientHeight;
    }
    if (top - EDGE < tocEl.scrollTop) tocEl.scrollTop = top - EDGE;
  }

  function scheduleDraw() {
    if (rafDraw) cancelAnimationFrame(rafDraw);
    rafDraw = requestAnimationFrame(() => {
      rafDraw = 0;
      drawPath();
    });
  }

  function scheduleScroll() {
    if (rafScroll) return;
    rafScroll = requestAnimationFrame(() => {
      rafScroll = 0;
      updateActive();
    });
  }

  const controller = new AbortController();
  const { signal } = controller;
  window.addEventListener("scroll", scheduleScroll, { passive: true, signal });
  window.addEventListener("resize", scheduleDraw, { signal });

  const resizeObserver =
    "ResizeObserver" in window ? new ResizeObserver(scheduleDraw) : null;
  resizeObserver?.observe(tocEl);
  resizeObserver?.observe(articleEl);

  drawPath();
  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (!signal.aborted) scheduleDraw();
    });
  }

  cleanup = () => {
    controller.abort();
    resizeObserver?.disconnect();
    if (rafDraw) cancelAnimationFrame(rafDraw);
    if (rafScroll) cancelAnimationFrame(rafScroll);
    track.svg.remove();
    active.svg.remove();
  };

  return true;
}


function isVisibleNavLink(link, navEl) {
  let node = link.parentElement;
  while (node && node !== navEl) {
    if (
      node.classList.contains("folder-children") &&
      node.parentElement?.tagName === "DETAILS" &&
      !node.parentElement.open
    ) {
      return false;
    }
    node = node.parentElement;
  }
  return true;
}

function findVisibleSelected(allLinks, visibleSet, navEl) {
  const selected = allLinks.find((link) => link.classList.contains("selected"));
  if (!selected) return null;
  if (visibleSet.has(selected)) return selected;

  // 선택된 문서가 접힌 폴더 안에 있으면, 화면에 보이는 가장 가까운 상위 폴더를 강조한다.
  let folder = selected.closest("details.folder-group");
  while (folder && navEl.contains(folder)) {
    const summaryLink = folder.querySelector(":scope > summary > a");
    if (summaryLink && visibleSet.has(summaryLink)) return summaryLink;
    folder = folder.parentElement?.closest("details.folder-group") || null;
  }
  return null;
}

export function mountNavIndicator(navEl, { tab = "" } = {}) {
  unmountNavIndicator();
  if (!navEl) return false;

  const allLinks = [...navEl.querySelectorAll("a")];
  if (!allLinks.length) return false;

  const track = createLineSvg("toc-line-track");
  const active = createLineSvg("toc-line-active");
  navEl.prepend(track.svg, active.svg);

  const reduceMotion = () =>
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

  let rafDraw = 0;
  let initialized = false;
  let currentHeight = 0;
  let currentTop = 0;
  let currentBottom = 0;

  function drawPath() {
    const visibleLinks = allLinks.filter((link) => isVisibleNavLink(link, navEl));
    if (!visibleLinks.length) {
      active.svg.style.opacity = "0";
      return;
    }

    const navRect = navEl.getBoundingClientRect();
    const measured = visibleLinks.map((link) => {
      const box = link.closest("summary") || link;
      const rect = box.getBoundingClientRect();
      return {
        link,
        depth: Number(link.dataset.navDepth) || 0,
        top: rect.top - navRect.top + navEl.scrollTop,
        bottom: rect.bottom - navRect.top + navEl.scrollTop,
      };
    });

    const { d, width, height } = buildTocPath(measured);
    if (!height) {
      active.svg.style.opacity = "0";
      return;
    }

    for (const layer of [track, active]) {
      layer.svg.setAttribute("width", String(width));
      layer.svg.setAttribute("height", String(height));
      layer.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      layer.path.setAttribute("d", d);
    }

    const visibleSet = new Set(visibleLinks);
    const targetLink = findVisibleSelected(allLinks, visibleSet, navEl);
    const selectedIndex = targetLink
      ? measured.findIndex((item) => item.link === targetLink)
      : -1;

    if (selectedIndex < 0) {
      active.svg.style.opacity = "0";
      lastNavState = null;
      currentHeight = height;
      initialized = true;
      return;
    }

    const { top, bottom } = computeActiveClipRange(
      measured,
      selectedIndex,
      selectedIndex,
      height,
    );
    const nextClip = `inset(${top}px 0px ${Math.max(0, height - bottom)}px 0px)`;

    const animateFrom = (fromTop, fromBottom) => {
      const seg = Math.max(4, fromBottom - fromTop);
      const startTop = Math.max(0, Math.min(Math.max(0, height - seg), fromTop));
      const startBottom = Math.max(startTop, Math.min(height, startTop + seg));
      active.svg.style.transition = "none";
      active.svg.style.opacity = "1";
      active.svg.style.clipPath = `inset(${startTop}px 0px ${Math.max(0, height - startBottom)}px 0px)`;
      active.svg.getBoundingClientRect();
      active.svg.style.transition = "";
    };

    if (!initialized) {
      if (!reduceMotion() && lastNavState && lastNavState.tab === tab) {
        animateFrom(lastNavState.top, lastNavState.bottom);
      } else {
        active.svg.style.transition = "none";
        active.svg.style.opacity = "1";
        active.svg.style.clipPath = nextClip;
        active.svg.getBoundingClientRect();
        active.svg.style.transition = "";
        currentHeight = height;
        currentTop = top;
        currentBottom = bottom;
        lastNavState = { tab, top, bottom };
        initialized = true;
        return;
      }
    } else if (height !== currentHeight && !reduceMotion()) {
      // 폴더 펼침/접힘으로 SVG 전체 높이가 바뀌면 이전 clip-path의 하단 여백 기준이 어긋나므로
      // 새 높이 기준으로 시작 구간을 재고정한 뒤 부드럽게 이동시킨다.
      animateFrom(currentTop, currentBottom);
    }

    active.svg.style.opacity = "1";
    active.svg.style.clipPath = nextClip;
    currentHeight = height;
    currentTop = top;
    currentBottom = bottom;
    lastNavState = { tab, top, bottom };
    initialized = true;
  }

  function scheduleDraw() {
    if (rafDraw) cancelAnimationFrame(rafDraw);
    rafDraw = requestAnimationFrame(() => {
      rafDraw = 0;
      drawPath();
    });
  }

  const controller = new AbortController();
  const { signal } = controller;
  window.addEventListener("resize", scheduleDraw, { signal });
  navEl.addEventListener("toggle", scheduleDraw, { capture: true, signal });

  const resizeObserver =
    "ResizeObserver" in window ? new ResizeObserver(scheduleDraw) : null;
  resizeObserver?.observe(navEl);

  drawPath();
  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (!signal.aborted) scheduleDraw();
    });
  }

  navCleanup = () => {
    controller.abort();
    resizeObserver?.disconnect();
    if (rafDraw) cancelAnimationFrame(rafDraw);
    track.svg.remove();
    active.svg.remove();
  };

  return true;
}
