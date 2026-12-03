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

let cleanup = null;

export function unmountTocIndicator() {
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
}

export function mountTocIndicator(tocEl, articleEl) {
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

  function createSvg(className) {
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

  const track = createSvg("toc-line-track");
  const active = createSvg("toc-line-active");
  tocEl.prepend(track.svg, active.svg);

  let totalHeight = 0;
  let rafDraw = 0;
  let rafScroll = 0;
  let activeKey = "";

  function drawPath() {
    const measured = links.map((link) => ({
      depth: Number(link.dataset.tocDepth) || 0,
      top: link.offsetTop,
      bottom: link.offsetTop + link.offsetHeight,
    }));
    const { d, width, height } = buildTocPath(measured);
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
      return;
    }

    // 첫 항목 위와 마지막 항목 아래에는 여백이 없다(style.css).
    const first = links[indices[0]];
    const last = links[indices.at(-1)];
    const top = first.offsetTop + (first === links[0] ? 0 : PAD_Y);
    const bottom =
      last.offsetTop + last.offsetHeight - (last === links.at(-1) ? 0 : PAD_Y);
    active.svg.style.opacity = "1";
    active.svg.style.clipPath = `inset(${top}px 0px ${totalHeight - bottom}px 0px)`;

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

  scheduleDraw();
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
