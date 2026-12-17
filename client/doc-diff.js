import { enhanceCodeBlocks } from "./code-block.js";
import { mountTocIndicator } from "./toc-indicator.js";

const historyCache = new Map();

export function normalizeDiffText(text = "") {
  return String(text).replace(/\s+/g, " ").trim();
}

export function diffSequence(baseList, targetList, keyOf = (item) => item) {
  const m = baseList.length;
  const n = targetList.length;
  const baseKeys = baseList.map(keyOf);
  const targetKeys = targetList.map(keyOf);

  // LCS DP table (guarded for very large documents)
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (baseKeys[i] === targetKeys[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }

  const rawOps = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (baseKeys[i] === targetKeys[j]) {
      rawOps.push({ type: "equal", baseIndex: i, targetIndex: j });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawOps.push({ type: "remove", baseIndex: i });
      i++;
    } else {
      rawOps.push({ type: "add", targetIndex: j });
      j++;
    }
  }
  while (i < m) rawOps.push({ type: "remove", baseIndex: i++ });
  while (j < n) rawOps.push({ type: "add", targetIndex: j++ });

  // Pair contiguous remove + add blocks into modify ops where possible
  const ops = [];
  let idx = 0;
  while (idx < rawOps.length) {
    if (rawOps[idx].type === "equal") {
      ops.push(rawOps[idx++]);
      continue;
    }
    const removes = [];
    const adds = [];
    while (idx < rawOps.length && rawOps[idx].type !== "equal") {
      if (rawOps[idx].type === "remove") removes.push(rawOps[idx].baseIndex);
      else adds.push(rawOps[idx].targetIndex);
      idx++;
    }
    const pairs = Math.min(removes.length, adds.length);
    for (let k = 0; k < pairs; k++) {
      ops.push({ type: "modify", baseIndex: removes[k], targetIndex: adds[k] });
    }
    for (let k = pairs; k < removes.length; k++) {
      ops.push({ type: "remove", baseIndex: removes[k] });
    }
    for (let k = pairs; k < adds.length; k++) {
      ops.push({ type: "add", targetIndex: adds[k] });
    }
  }
  return ops;
}

const escapeHtml = (value = "") =>
  String(value).replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );

function formatShortDate(iso) {
  if (!iso || Number.isNaN(Date.parse(iso))) return "";
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function collectLeafBlocks(container) {
  const blocks = [];
  const walk = (node) => {
    for (const child of node.children) {
      const tag = child.tagName;
      if (tag === "H1") continue;
      if (
        tag === "UL" ||
        tag === "OL" ||
        tag === "SECTION" ||
        tag === "DIV" ||
        tag === "ASIDE" ||
        tag === "BLOCKQUOTE"
      ) {
        if (child.classList.contains("callout-title") || child.classList.contains("section-tools")) {
          continue;
        }
        walk(child);
        continue;
      }
      if (tag === "TABLE") {
        for (const tr of child.querySelectorAll("tbody tr, tr")) {
          if (tr.closest("thead")) continue;
          blocks.push({
            el: tr,
            tag: "TR",
            text: normalizeDiffText(tr.textContent),
          });
        }
        continue;
      }
      if (tag === "LI") {
        const clone = child.cloneNode(true);
        clone.querySelectorAll("ul, ol").forEach((nested) => nested.remove());
        blocks.push({
          el: child,
          tag: "LI",
          text: normalizeDiffText(clone.textContent),
        });
        for (const nested of child.querySelectorAll(":scope > ul, :scope > ol")) {
          walk(nested);
        }
        continue;
      }
      if (/^(H[2-6]|P|PRE)$/.test(tag)) {
        const text = normalizeDiffText(child.textContent);
        if (text) blocks.push({ el: child, tag, text });
      }
    }
  };
  walk(container);
  return blocks;
}

function wrapElementInlineMark(el, { id, prevText, meta }) {
  if (el.tagName === "PRE") {
    el.classList.add("doc-diff-pre-changed");
    el.setAttribute("data-diff-change", String(id));
    el.setAttribute("data-diff-prev", prevText);
    el.setAttribute("data-diff-meta", meta);
    el.setAttribute("tabindex", "0");
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", "변경 전 내용 비교");
    return;
  }

  const mark = document.createElement("mark");
  mark.className = "doc-diff-add";
  mark.setAttribute("data-diff-change", String(id));
  mark.setAttribute("data-diff-prev", prevText);
  mark.setAttribute("data-diff-meta", meta);
  mark.setAttribute("tabindex", "0");
  mark.setAttribute("role", "button");
  mark.setAttribute("aria-label", "변경 전 내용 비교");

  // Preserve nested lists inside <li> outside the <mark>
  const nestedLists = [];
  if (el.tagName === "LI") {
    for (const child of [...el.children]) {
      if (child.tagName === "UL" || child.tagName === "OL") {
        nestedLists.push(child);
        child.remove();
      }
    }
  }
  while (el.firstChild) mark.append(el.firstChild);
  el.append(mark, ...nestedLists);
}

function buildDiffViews(baseVersion, targetVersion) {
  const baseWrap = document.createElement("div");
  const targetWrap = document.createElement("div");
  baseWrap.innerHTML = baseVersion.html;
  targetWrap.innerHTML = targetVersion.html;

  // Strip duplicate h1 inside diff body (page h1 stays at top)
  baseWrap.querySelector("h1")?.remove();
  targetWrap.querySelector("h1")?.remove();

  const splitLeftWrap = baseWrap.cloneNode(true);
  const splitRightWrap = targetWrap.cloneNode(true);
  splitLeftWrap.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  splitRightWrap.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));

  const baseBlocks = collectLeafBlocks(baseWrap);
  const targetBlocks = collectLeafBlocks(targetWrap);
  const splitLeftBlocks = collectLeafBlocks(splitLeftWrap);
  const splitRightBlocks = collectLeafBlocks(splitRightWrap);

  const ops = diffSequence(baseBlocks, targetBlocks, (b) => `${b.tag}:${b.text}`);
  const meta = `${baseVersion.version} (${formatShortDate(baseVersion.date)}${baseVersion.author ? ` · ${baseVersion.author}` : ""}) → ${targetVersion.version} (${formatShortDate(targetVersion.date)}${targetVersion.author ? ` · ${targetVersion.author}` : ""})`;

  let changeCount = 0;

  for (const op of ops) {
    if (op.type === "equal") continue;

    if (op.type === "modify") {
      const b = baseBlocks[op.baseIndex];
      const t = targetBlocks[op.targetIndex];
      const sl = splitLeftBlocks[op.baseIndex];
      const sr = splitRightBlocks[op.targetIndex];

      if (b.tag === "TR" && t.tag === "TR") {
        const bCells = [...b.el.children];
        const tCells = [...t.el.children];
        const slCells = [...sl.el.children];
        const srCells = [...sr.el.children];
        tCells.forEach((cell, c) => {
          const prevText = normalizeDiffText(bCells[c]?.textContent || "");
          const nextText = normalizeDiffText(cell.textContent);
          if (prevText === nextText) return;
          changeCount += 1;
          cell.classList.add("doc-diff-cell-changed");
          wrapElementInlineMark(cell, { id: changeCount, prevText, meta });
          if (slCells[c]) slCells[c].classList.add("doc-diff-cell-removed");
          if (srCells[c]) srCells[c].classList.add("doc-diff-cell-changed");
        });
      } else {
        changeCount += 1;
        wrapElementInlineMark(t.el, { id: changeCount, prevText: b.text, meta });
        sl.el.classList.add("doc-diff-block-removed");
        sr.el.classList.add("doc-diff-block-added");
      }
      continue;
    }

    if (op.type === "add") {
      const t = targetBlocks[op.targetIndex];
      const sr = splitRightBlocks[op.targetIndex];
      changeCount += 1;
      if (t.tag === "TR") {
        t.el.classList.add("doc-diff-cell-changed");
        t.el.setAttribute("data-diff-change", String(changeCount));
        t.el.setAttribute("data-diff-prev", "");
        t.el.setAttribute("data-diff-meta", meta);
        t.el.setAttribute("tabindex", "0");
        sr.el.classList.add("doc-diff-cell-changed");
      } else {
        wrapElementInlineMark(t.el, { id: changeCount, prevText: "", meta });
        sr.el.classList.add("doc-diff-block-added");
      }
      continue;
    }

    if (op.type === "remove") {
      const sl = splitLeftBlocks[op.baseIndex];
      sl.el.classList.add("doc-diff-block-removed");
    }
  }

  // Align top-level blocks into GitHub-style 2-column split rows so headings & sections stay horizontally synced
  const unwrapSearchSections = (container) => {
    for (const section of [...container.querySelectorAll(".search-section")]) {
      const content = section.querySelector(".section-content");
      if (content) {
        section.before(...content.children);
        section.remove();
      }
    }
  };
  unwrapSearchSections(splitLeftWrap);
  unwrapSearchSections(splitRightWrap);

  const leftTop = [...splitLeftWrap.children].filter((el) => el.tagName !== "HR");
  const rightTop = [...splitRightWrap.children].filter((el) => el.tagName !== "HR");
  const topOps = diffSequence(leftTop, rightTop, (el) => `${el.tagName}:${normalizeDiffText(el.textContent)}`);
  const splitRowsHtml = topOps
    .map((op) => {
      if (op.type === "equal" || op.type === "modify") {
        return `<div class="doc-diff-split-row"><div class="doc-diff-split-cell is-left">${leftTop[op.baseIndex].outerHTML}</div><div class="doc-diff-split-cell is-right">${rightTop[op.targetIndex].outerHTML}</div></div>`;
      }
      if (op.type === "remove") {
        return `<div class="doc-diff-split-row"><div class="doc-diff-split-cell is-left is-removed">${leftTop[op.baseIndex].outerHTML}</div><div class="doc-diff-split-cell is-right is-empty" aria-hidden="true"></div></div>`;
      }
      return `<div class="doc-diff-split-row"><div class="doc-diff-split-cell is-left is-empty" aria-hidden="true"></div><div class="doc-diff-split-cell is-right is-added">${rightTop[op.targetIndex].outerHTML}</div></div>`;
    })
    .join("");

  return {
    unifiedHtml: targetWrap.innerHTML,
    splitRowsHtml,
    changeCount,
  };
}

let activeCleanup = null;

export function unmountDocDiff() {
  activeCleanup?.();
  activeCleanup = null;
}

const HISTORY_ICON =
  '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>';
const CHEVRON_DOWN_ICON =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const CHEVRON_UP_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
const CHEVRON_DOWN_NAV_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const ARROW_RIGHT_ICON =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>';
const CLOSE_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const SEARCH_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
const CHECK_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

export function mountDocDiff(doc, articleEl, actionsHostEl, options = {}) {
  unmountDocDiff();
  if (!doc?.history?.url || doc.history.count < 2 || !articleEl || !actionsHostEl) return;
  const { enhanceContainer } = options;

  const openLabel = `변경 비교 (${doc.history.latestVersion})`;
  const entryBtn = document.createElement("button");
  entryBtn.type = "button";
  entryBtn.className = "doc-diff-entry";
  entryBtn.setAttribute("aria-label", openLabel);
  entryBtn.setAttribute("aria-pressed", "false");
  entryBtn.title = openLabel;
  entryBtn.innerHTML = HISTORY_ICON;
  actionsHostEl.prepend(entryBtn);

  let historyData = null;
  let diffOn = false;
  let mode = "unified";
  let baseIdx = 1;
  let targetIdx = 0;
  let changes = [];
  let currentIdx = 0;
  let activeTarget = null;
  let followRaf = 0;
  let scrollEndCleanup = null;
  let isAutoScrolling = false;
  let savedNodes = null;
  let anchorNode = null;
  let diffBar = null;
  let diffRoot = null;
  let popover = null;

  const controller = new AbortController();
  const { signal } = controller;

  function closePickers() {
    diffBar?.querySelectorAll(".doc-diff-picker.is-open").forEach((picker) => {
      picker.classList.remove("is-open");
      picker.querySelector(".doc-diff-picker-trigger")?.setAttribute("aria-expanded", "false");
    });
  }

  function stopFollowingPopover() {
    isAutoScrolling = false;
    if (followRaf) {
      cancelAnimationFrame(followRaf);
      followRaf = 0;
    }
    scrollEndCleanup?.();
    scrollEndCleanup = null;
  }

  function closePopover() {
    stopFollowingPopover();
    if (!popover) return;
    popover.classList.remove("is-visible");
    popover.setAttribute("aria-hidden", "true");
    changes.forEach((el) => el.classList.remove("is-open"));
    activeTarget = null;
  }

  function positionPopover(target) {
    if (!popover || !target) return false;
    const dockHeight = diffBar ? Math.ceil(diffBar.getBoundingClientRect().height) + 24 : 16;
    const headerBottom = (document.querySelector(".site-header")?.getBoundingClientRect().bottom || 105) + 10;
    const rect = target.getBoundingClientRect();

    // 타깃이 헤더 위나 하단 플로팅 바 아래로 벗어나면 팝오버를 자연스럽게 닫는다.
    if (rect.bottom < headerBottom || rect.top > window.innerHeight - dockHeight) {
      return false;
    }

    if (window.innerWidth <= 640) {
      popover.style.left = "";
      popover.style.top = "";
      popover.style.bottom = `${dockHeight}px`;
      popover.style.maxHeight = `${Math.max(180, Math.floor(window.innerHeight - headerBottom - dockHeight - 12))}px`;
      return true;
    }
    popover.style.bottom = "";
    popover.style.maxHeight = "";
    const popRect = popover.getBoundingClientRect();
    const margin = 12;
    const left = Math.min(Math.max(margin, rect.left), window.innerWidth - popRect.width - margin);
    let top = rect.bottom + 10;
    const maxTop = window.innerHeight - dockHeight - popRect.height;
    if (top > maxTop) {
      top = rect.top - popRect.height - 10;
    }
    top = Math.min(Math.max(headerBottom, top), Math.max(headerBottom, maxTop));
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
    return true;
  }

  function positionOpenPickerMenu() {
    const openPicker = diffBar?.querySelector(".doc-diff-picker.is-open");
    const menu = openPicker?.querySelector(".doc-diff-picker-menu");
    if (!menu) return;
    if (window.innerWidth <= 640 && diffBar) {
      const dockHeight = Math.ceil(diffBar.getBoundingClientRect().height) + 18;
      const headerBottom = (document.querySelector(".site-header")?.getBoundingClientRect().bottom || 105) + 12;
      menu.style.bottom = `${dockHeight}px`;
      menu.style.maxHeight = `${Math.max(200, Math.floor(window.innerHeight - headerBottom - dockHeight - 12))}px`;
    } else {
      menu.style.bottom = "";
      menu.style.maxHeight = "";
    }
  }

  function syncResponsiveMode() {
    if (!diffOn) return;
    if (window.innerWidth <= 960 && mode === "split") {
      mode = "unified";
      document.body.classList.remove("is-diff-split");
      diffBar?.querySelectorAll("[data-mode]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.mode === "unified");
      });
    }
  }

  function openPopover(idx, { scroll = false } = {}) {
    if (!changes.length || !popover) return;
    stopFollowingPopover();
    currentIdx = (idx + changes.length) % changes.length;
    const target = changes[currentIdx];
    changes.forEach((el) => el.classList.remove("is-open"));
    target.classList.add("is-open");
    activeTarget = target;

    const base = historyData.versions[baseIdx];
    const curr = historyData.versions[targetIdx];
    diffBar.querySelector(".doc-diff-counter").textContent = `${currentIdx + 1} / ${changes.length}`;
    popover.querySelector(".doc-diff-pop-index").textContent = `${currentIdx + 1} / ${changes.length}`;
    popover.querySelector(".doc-diff-pop-prev-label").textContent = `${base.version} · 이전`;
    popover.querySelector(".doc-diff-pop-curr-label").textContent = `${curr.version} · 현재`;
    popover.querySelector(".doc-diff-pop-prev-text").textContent =
      target.dataset.diffPrev || "(이전 버전에 없던 신규 내용)";
    popover.querySelector(".doc-diff-pop-curr-text").textContent = normalizeDiffText(target.textContent);

    const dockHeight = diffBar ? Math.ceil(diffBar.getBoundingClientRect().height) + 18 : 16;
    const headerBottom = (document.querySelector(".site-header")?.getBoundingClientRect().bottom || 105) + 12;
    const initialRect = target.getBoundingClientRect();
    const alreadyInView =
      initialRect.top >= headerBottom + 20 &&
      initialRect.bottom <= window.innerHeight - dockHeight - 20;

    if (!scroll || alreadyInView) {
      popover.classList.add("is-visible");
      popover.setAttribute("aria-hidden", "false");
      positionPopover(target);
      return;
    }

    // Off-screen target: keep popover hidden during smooth scroll until it truly lands in view
    popover.classList.remove("is-visible");
    popover.setAttribute("aria-hidden", "true");
    isAutoScrolling = true;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });

    const revealAtFinalPosition = () => {
      stopFollowingPopover();
      if (activeTarget !== target) return;
      if (positionPopover(target)) {
        popover.classList.add("is-visible");
        popover.setAttribute("aria-hidden", "false");
      }
    };
    if (reduce) {
      followRaf = requestAnimationFrame(() => {
        followRaf = 0;
        revealAtFinalPosition();
      });
      return;
    }

    const onScrollEnd = () => revealAtFinalPosition();
    window.addEventListener("scrollend", onScrollEnd, { once: true });
    scrollEndCleanup = () => window.removeEventListener("scrollend", onScrollEnd);

    const startedAt = performance.now();
    let lastTop = Math.round(target.getBoundingClientRect().top);
    let lastMovedAt = startedAt;
    const track = (now) => {
      if (activeTarget !== target) {
        stopFollowingPopover();
        return;
      }
      const rect = target.getBoundingClientRect();
      const top = Math.round(rect.top);
      const inSafeView = rect.bottom >= headerBottom && rect.top <= window.innerHeight - dockHeight;
      if (top !== lastTop) {
        lastTop = top;
        lastMovedAt = now;
      }
      const settled = inSafeView && now - lastMovedAt >= 80 && now - startedAt >= 120;
      const timedOut = now - startedAt >= 2500;
      if (settled || timedOut) {
        revealAtFinalPosition();
      } else {
        followRaf = requestAnimationFrame(track);
      }
    };
    followRaf = requestAnimationFrame(track);
  }

  function renderPickerList(pickerEl, getIdx, setIdx, query = "") {
    const list = pickerEl.querySelector(".doc-diff-picker-list");
    const q = query.trim().toLowerCase();
    const selected = getIdx();
    const filtered = historyData.versions
      .map((v, idx) => ({ v, idx }))
      .filter(({ v }) =>
        !q || `${v.version} ${formatShortDate(v.date)} ${v.author} ${v.message}`.toLowerCase().includes(q),
      );
    const latestYear = formatShortDate(historyData.versions[0]?.date).slice(0, 4);
    const formatPickerDate = (dateStr) => {
      const full = formatShortDate(dateStr);
      if (!full) return "";
      if (latestYear && full.startsWith(`${latestYear}-`)) return full.slice(5).replace("-", ".");
      return full.replaceAll("-", ".");
    };
    list.innerHTML = filtered.length
      ? filtered
          .map(({ v, idx }) => {
            const meta = [formatPickerDate(v.date), v.author].filter(Boolean).join(" · ");
            return `
            <button type="button" class="doc-diff-picker-item${idx === selected ? " is-selected" : ""}" data-idx="${idx}">
              <span class="doc-diff-picker-top">
                <strong class="doc-diff-picker-ver">${escapeHtml(v.version)}</strong>
                ${idx === 0 ? '<span class="doc-diff-pill-latest">최신</span>' : ""}
                <span class="doc-diff-picker-meta">${escapeHtml(meta)}</span>
                ${idx === selected ? `<span class="doc-diff-picker-check" aria-hidden="true">${CHECK_ICON}</span>` : ""}
              </span>
              <span class="doc-diff-picker-msg">${escapeHtml(v.message || v.shortHash)}</span>
            </button>`;
          })
          .join("")
      : '<div class="doc-diff-picker-empty">일치하는 버전이 없습니다</div>';

    list.querySelectorAll(".doc-diff-picker-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        setIdx(Number(btn.dataset.idx));
        closePickers();
        renderDiffView();
      });
    });
  }

  function syncPickerLabels() {
    if (!diffBar || !historyData) return;
    const base = historyData.versions[baseIdx];
    const target = historyData.versions[targetIdx];
    const shortLabel = (version, idx) => {
      if (idx === 0) return "최신";
      const d = formatShortDate(version.date);
      return d ? d.slice(5).replace("-", ".") : version.shortHash;
    };
    const basePicker = diffBar.querySelector('[data-picker="base"]');
    const targetPicker = diffBar.querySelector('[data-picker="target"]');
    basePicker.querySelector(".v-tag").textContent = base.version;
    basePicker.querySelector(".v-label").textContent = `· ${shortLabel(base, baseIdx)}`;
    targetPicker.querySelector(".v-tag").textContent = target.version;
    targetPicker.querySelector(".v-label").textContent = `· ${shortLabel(target, targetIdx)}`;
  }

  function createDiffChrome() {
    if (diffBar) return;
    const historyLink = historyData.historyUrl
      ? `<a href="${escapeHtml(historyData.historyUrl)}" target="_blank" rel="noopener noreferrer">GitHub 전체 이력 ↗</a>`
      : "";
    const pickerMarkup = (kind) => `
      <div class="doc-diff-picker" data-picker="${kind}">
        <button type="button" class="doc-diff-picker-trigger" aria-expanded="false">
          <span class="v-tag"></span>
          <span class="v-label"></span>
          <span class="v-caret" aria-hidden="true">${CHEVRON_DOWN_ICON}</span>
        </button>
        <div class="doc-diff-picker-menu">
          <div class="doc-diff-picker-search-wrap">
            <span class="doc-diff-picker-search-icon" aria-hidden="true">${SEARCH_ICON}</span>
            <input type="search" class="doc-diff-picker-search" placeholder="버전, 날짜, 작성자, 메시지 검색..." />
          </div>
          <div class="doc-diff-picker-list"></div>
          <div class="doc-diff-picker-foot">
            <span>최근 ${historyData.versions.length}개 이력</span>
            ${historyLink}
          </div>
        </div>
      </div>`;

    diffBar = document.createElement("div");
    diffBar.className = "doc-diff-bar";
    diffBar.setAttribute("role", "region");
    diffBar.setAttribute("aria-label", "문서 변경 비교 도구");
    diffBar.innerHTML = `
      <div class="doc-diff-bar-inner">
        <div class="doc-diff-bar-left">
          <div class="doc-diff-version-pair">
            ${pickerMarkup("base")}
            <span class="doc-diff-arrow" aria-hidden="true">${ARROW_RIGHT_ICON}</span>
            ${pickerMarkup("target")}
          </div>
          <div class="doc-diff-nav">
            <span class="doc-diff-counter">0 / 0</span>
            <button type="button" class="doc-diff-nav-btn" data-nav="prev" title="이전 변경" aria-label="이전 변경">${CHEVRON_UP_ICON}</button>
            <button type="button" class="doc-diff-nav-btn" data-nav="next" title="다음 변경" aria-label="다음 변경">${CHEVRON_DOWN_NAV_ICON}</button>
          </div>
        </div>
        <div class="doc-diff-bar-right">
          <div class="doc-diff-segmented" role="group" aria-label="보기 방식">
            <button type="button" data-mode="unified" class="is-active">본문</button>
            <button type="button" data-mode="split">좌우</button>
          </div>
          <button type="button" class="doc-diff-close" title="변경 비교 닫기 (Esc)" aria-label="변경 비교 닫기">${CLOSE_ICON}</button>
        </div>
      </div>`;

    document.querySelector(".site-header")?.after(diffBar);

    const wirePicker = (kind, getIdx, setIdx) => {
      const el = diffBar.querySelector(`[data-picker="${kind}"]`);
      const trigger = el.querySelector(".doc-diff-picker-trigger");
      const search = el.querySelector(".doc-diff-picker-search");
      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        const wasOpen = el.classList.contains("is-open");
        closePickers();
        if (!wasOpen) {
          el.classList.add("is-open");
          trigger.setAttribute("aria-expanded", "true");
          positionOpenPickerMenu();
          search.value = "";
          renderPickerList(el, getIdx, setIdx, "");
          window.setTimeout(() => search.focus(), 0);
        }
      });
      search.addEventListener("input", () => renderPickerList(el, getIdx, setIdx, search.value));
      el.addEventListener("click", (e) => e.stopPropagation());
    };
    wirePicker("base", () => baseIdx, (i) => { baseIdx = i; });
    wirePicker("target", () => targetIdx, (i) => { targetIdx = i; });

    diffBar.querySelector('[data-nav="prev"]').addEventListener("click", (e) => {
      e.stopPropagation();
      openPopover(currentIdx - 1, { scroll: true });
    });
    diffBar.querySelector('[data-nav="next"]').addEventListener("click", (e) => {
      e.stopPropagation();
      openPopover(currentIdx + 1, { scroll: true });
    });
    diffBar.querySelector(".doc-diff-close").addEventListener("click", exitDiffMode);
    diffBar.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        mode = btn.dataset.mode;
        diffBar.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("is-active", b === btn));
        document.body.classList.toggle("is-diff-split", mode === "split");
        if (mode !== "unified") closePopover();
      });
    });

    popover = document.createElement("aside");
    popover.className = "doc-diff-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "이전 버전과 변경 내용 비교");
    popover.setAttribute("aria-hidden", "true");
    popover.innerHTML = `
      <div class="doc-diff-pop-head">
        <div class="doc-diff-pop-title"><span class="doc-diff-pop-index"></span></div>
        <div class="doc-diff-pop-actions">
          <button type="button" class="doc-diff-nav-btn" data-pop-nav="prev" title="이전 변경" aria-label="이전 변경">${CHEVRON_UP_ICON}</button>
          <button type="button" class="doc-diff-nav-btn" data-pop-nav="next" title="다음 변경" aria-label="다음 변경">${CHEVRON_DOWN_NAV_ICON}</button>
          <button type="button" class="doc-diff-nav-btn" data-pop-close title="닫기 (Esc)" aria-label="닫기">${CLOSE_ICON}</button>
        </div>
      </div>
      <div class="doc-diff-pop-body">
        <div class="doc-diff-box is-prev">
          <div class="doc-diff-box-label"><span class="doc-diff-pop-prev-label"></span></div>
          <div class="doc-diff-box-text doc-diff-pop-prev-text"></div>
        </div>
        <div class="doc-diff-box is-curr">
          <div class="doc-diff-box-label"><span class="doc-diff-pop-curr-label"></span></div>
          <div class="doc-diff-box-text doc-diff-pop-curr-text"></div>
        </div>
      </div>`;
    document.body.append(popover);

    popover.querySelector('[data-pop-nav="prev"]').addEventListener("click", () => openPopover(currentIdx - 1, { scroll: true }));
    popover.querySelector('[data-pop-nav="next"]').addEventListener("click", () => openPopover(currentIdx + 1, { scroll: true }));
    popover.querySelector("[data-pop-close]").addEventListener("click", closePopover);

    document.addEventListener("click", (e) => {
      closePickers();
      if (activeTarget && popover && !popover.contains(e.target) && !activeTarget.contains(e.target)) {
        closePopover();
      }
    }, { signal });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (diffBar?.querySelector(".doc-diff-picker.is-open")) closePickers();
      else if (activeTarget) closePopover();
      else if (diffOn) exitDiffMode();
    }, { signal });

    window.addEventListener("scroll", () => {
      if (!isAutoScrolling && activeTarget && popover?.classList.contains("is-visible")) {
        if (!positionPopover(activeTarget)) closePopover();
      }
    }, { passive: true, signal });
    window.addEventListener("resize", () => {
      syncResponsiveMode();
      positionOpenPickerMenu();
      if (activeTarget && popover?.classList.contains("is-visible")) {
        if (!positionPopover(activeTarget)) closePopover();
      }
    }, { passive: true, signal });
  }

  function renderDiffView({ scrollTop } = {}) {
    if (!diffRoot || !historyData) return;
    closePopover();
    syncPickerLabels();

    const base = historyData.versions[baseIdx];
    const target = historyData.versions[targetIdx];
    const same = base.hash === target.hash;
    const { unifiedHtml, splitRowsHtml, changeCount } = buildDiffViews(base, target);

    diffRoot.innerHTML = `
      <div class="doc-diff-unified">
        ${same ? '<div class="doc-diff-same-banner">동일한 버전입니다. 상단에서 다른 기준 버전을 선택해 비교해보세요.</div>' : ""}
        ${unifiedHtml}
      </div>
      <div class="doc-diff-split">
        <div class="doc-diff-split-frame">
          <div class="doc-diff-split-row is-header">
            <div class="doc-diff-split-head is-left">
              <span>기준 · ${escapeHtml(base.version)}${base.author ? ` (${escapeHtml(base.author)})` : ""}</span>
              <span class="doc-diff-split-sub">${escapeHtml(formatShortDate(base.date))} · ${escapeHtml(base.message || base.shortHash)}</span>
            </div>
            <div class="doc-diff-split-head is-right">
              <span>비교 · ${escapeHtml(target.version)}${target.author ? ` (${escapeHtml(target.author)})` : ""}</span>
              <span class="doc-diff-split-sub">${escapeHtml(formatShortDate(target.date))} · ${escapeHtml(target.message || target.shortHash)}</span>
            </div>
          </div>
          ${splitRowsHtml}
        </div>
      </div>`;

    if (typeof enhanceContainer === "function") {
      const unifiedPane = diffRoot.querySelector(".doc-diff-unified");
      if (unifiedPane) enhanceContainer(unifiedPane);
      for (const cell of diffRoot.querySelectorAll(".doc-diff-split-cell")) {
        for (const table of cell.querySelectorAll("table")) {
          if (table.closest(".table-scroll")) continue;
          const scroll = document.createElement("div");
          scroll.className = "table-scroll";
          table.before(scroll);
          scroll.append(table);
        }
        enhanceCodeBlocks(cell);
      }
    } else {
      for (const table of diffRoot.querySelectorAll("table")) {
        if (table.closest(".table-scroll")) continue;
        const scroll = document.createElement("div");
        scroll.className = "table-scroll";
        table.before(scroll);
        scroll.append(table);
      }
      enhanceCodeBlocks(diffRoot);
    }

    if (typeof scrollTop === "number") {
      window.scrollTo({ top: scrollTop, behavior: "instant" });
    }
    const tocEl = document.querySelector("#toc");
    if (tocEl) mountTocIndicator(tocEl, articleEl);

    changes = [...diffRoot.querySelectorAll(".doc-diff-unified [data-diff-change]")];
    currentIdx = 0;
    diffBar.querySelector(".doc-diff-counter").textContent = changes.length ? `1 / ${changes.length}` : "0 / 0";

    changes.forEach((el, idx) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        e.stopPropagation();
        if (activeTarget === el && popover.classList.contains("is-visible")) closePopover();
        else openPopover(idx);
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openPopover(idx);
        }
      });
    });
  }

  async function enterDiffMode() {
    if (diffOn) return;
    entryBtn.disabled = true;
    try {
      if (!historyData) {
        if (historyCache.has(doc.history.url)) {
          historyData = historyCache.get(doc.history.url);
        } else {
          const response = await fetch(doc.history.url);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          historyData = await response.json();
          historyCache.set(doc.history.url, historyData);
        }
      }
      if (signal.aborted || !historyData?.versions || historyData.versions.length < 2) return;

      createDiffChrome();
      const scrollYBefore = window.scrollY;
      // Prepare diffRoot in memory before swapping out savedNodes so document height never collapses
      anchorNode =
        articleEl.querySelector(".document-modified") ||
        articleEl.querySelector(".document-title") ||
        articleEl.querySelector("h1");
      diffRoot = document.createElement("div");
      diffRoot.className = "doc-diff-root";

      articleEl.dispatchEvent(new Event("diff-enter"));
      diffOn = true;
      document.body.classList.add("is-diff-mode");
      document.body.classList.toggle("is-diff-split", mode === "split");
      entryBtn.classList.add("is-active");
      entryBtn.setAttribute("aria-pressed", "true");
      entryBtn.setAttribute("aria-label", "변경 비교 닫기");
      entryBtn.title = "변경 비교 닫기";

      savedNodes = [];
      let cursor = anchorNode ? anchorNode.nextSibling : articleEl.firstChild;
      while (cursor) {
        const next = cursor.nextSibling;
        savedNodes.push(cursor);
        cursor = next;
      }
      if (anchorNode) anchorNode.after(diffRoot);
      else articleEl.append(diffRoot);
      for (const node of savedNodes) node.remove();

      renderDiffView({ scrollTop: scrollYBefore });
    } catch {
      entryBtn.title = "변경 이력을 불러오지 못했습니다";
    } finally {
      entryBtn.disabled = false;
    }
  }

  function exitDiffMode() {
    if (!diffOn) return;
    const scrollYBefore = window.scrollY;
    closePickers();
    closePopover();
    diffOn = false;
    mode = "unified";
    document.body.classList.remove("is-diff-mode", "is-diff-split");
    if (savedNodes) {
      if (anchorNode && anchorNode.isConnected) anchorNode.after(...savedNodes);
      else articleEl.append(...savedNodes);
      savedNodes = null;
    }
    diffRoot?.remove();
    diffRoot = null;
    articleEl.dispatchEvent(new Event("diff-exit"));
    anchorNode = null;
    diffBar?.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.mode === "unified");
    });
    entryBtn.classList.remove("is-active");
    entryBtn.setAttribute("aria-pressed", "false");
    entryBtn.setAttribute("aria-label", openLabel);
    entryBtn.title = openLabel;
    window.scrollTo({ top: scrollYBefore, behavior: "instant" });
    const tocEl = document.querySelector("#toc");
    if (tocEl) mountTocIndicator(tocEl, articleEl);
  }

  entryBtn.addEventListener("click", () => {
    if (diffOn) exitDiffMode();
    else enterDiffMode();
  });

  activeCleanup = () => {
    controller.abort();
    exitDiffMode();
    diffBar?.remove();
    popover?.remove();
    entryBtn.remove();
    diffBar = null;
    popover = null;
  };
}
