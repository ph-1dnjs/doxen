import { renderApiReference } from "./api-reference/page.js";
import { searchDocuments, matchRanges, matchesRow } from "./search.js";
import { initAssistant } from "./assistant.js";
import { attachComments } from "./comments.js";
import { mountTocIndicator, unmountTocIndicator, mountNavIndicator, unmountNavIndicator } from "./toc-indicator.js";
import { initTheme } from "./theme.js";
import { mountFigmaPanel, unmountFigmaPanel } from "./figma.js";
import { enhanceCodeBlocks } from "./code-block.js";
import { enhanceHeadingAnchors } from "./heading-anchor.js";
import { enhanceImageLightbox, closeImageLightbox } from "./image-lightbox.js";
import { copyMarkdownSource } from "./copy-markdown.js";
import { initBackToTop, updateBackToTop } from "./back-to-top.js";
import { mountDocDiff, unmountDocDiff } from "./doc-diff.js";

initTheme();
initBackToTop();

const $ = (selector) => document.querySelector(selector);
// #toc에는 목차 표시용 SVG도 들어가므로 링크만 고른다.
const tocLinks = () => [...document.querySelectorAll("#toc > a")];
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const route = (id, anchor = "") =>
  `#/${encodeURIComponent(id)}${anchor ? `/${encodeURIComponent(anchor)}` : ""}`;
let site;
let current;
let activeTab;
let pendingQuery = "";
const openFolders = new Set();
const folderReadme = (tab, folder = "") => site.documents.find(
  (doc) => doc.tab === tab && doc.path.toLowerCase() === `${folder}readme.md`.toLowerCase(),
);
const tabHome = (tab) => folderReadme(tab) || site.documents.find((doc) => doc.tab === tab);
const dialog = $("#search-dialog");
document.addEventListener("click", (event) => {
  const actions = document.querySelector(".document-actions[open]");
  if (actions && !actions.contains(event.target)) actions.open = false;
});
document.addEventListener("keydown", (event) => {
  const actions = document.querySelector(".document-actions[open]");
  if (event.key === "Escape" && actions && !wideNav) { actions.open = false; actions.querySelector("summary").focus(); }
});

let wideNav;
let wideNavPinned = false;
let wideNavTimer;
function closeWideNav() {
  clearTimeout(wideNavTimer);
  if (!wideNav) return;
  $(".wide-nav-backdrop").hidden = true;
  wideNav.panel.classList.remove("is-overlay-open");
  wideNav.button.setAttribute("aria-expanded", "false");
  wideNav = undefined;
  wideNavPinned = false;
}
$(".wide-nav-close").onclick = closeWideNav;
for (const edge of document.querySelectorAll(".wide-nav-edge")) {
  const button = edge.querySelector("button");
  const panel = document.getElementById(button.getAttribute("aria-controls"));
  const navigation = { edge, button, panel };
  const contains = (node) => edge.contains(node) || panel.contains(node);
  const open = (pinned) => {
    closeWideNav();
    wideNav = navigation;
    wideNavPinned = pinned;
    panel.classList.add("is-overlay-open");
    $(".wide-nav-backdrop").hidden = panel.id !== "document-sidebar";
    button.setAttribute("aria-expanded", "true");
  };
  edge.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "mouse" || panel.id === "document-sidebar") return;
    clearTimeout(wideNavTimer);
    if (wideNav !== navigation && !wideNavPinned) {
      wideNavTimer = setTimeout(() => open(false), 180);
    }
  });
  panel.addEventListener("pointerenter", () => {
    if (wideNav === navigation) clearTimeout(wideNavTimer);
  });
  for (const element of [edge, panel]) {
    element.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "mouse" || contains(event.relatedTarget)) return;
      clearTimeout(wideNavTimer);
      if (wideNav === navigation && !wideNavPinned) {
        wideNavTimer = setTimeout(() => {
          if (panel.id === "document-toc" || !contains(document.activeElement)) closeWideNav();
        }, 250);
      }
    });
  }
  button.addEventListener("click", (event) => {
    if (wideNav === navigation && wideNavPinned) closeWideNav();
    else open(panel.id === "document-sidebar" || event.detail === 0);
  });
  panel.addEventListener("click", (event) => {
    if (wideNav === navigation && event.target.closest("a") &&
        !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      closeWideNav();
      $("#content").focus({ preventScroll: true });
    }
  });
}
document.addEventListener("click", (event) => {
  if (wideNav && !wideNav.edge.contains(event.target) && !wideNav.panel.contains(event.target)) closeWideNav();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !wideNav || $("dialog[open]")) return;
  const { button } = wideNav;
  closeWideNav();
  button.focus({ preventScroll: true });
});

function captureReadingPosition() {
  const scrollTop = window.scrollY;
  const anchor = scrollTop > 0 && [...$("#article").querySelectorAll(
    "h1, h2, h3, h4, h5, h6, p, li, pre, tr, img, hr",
  )].find((element) => {
    const bounds = element.getBoundingClientRect();
    return bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight;
  });
  return { anchor, top: anchor ? anchor.getBoundingClientRect().top : 0, scrollTop };
}
function restoreReadingPosition(position) {
  window.scrollTo({
    top: position.anchor?.isConnected ? window.scrollY + position.anchor.getBoundingClientRect().top - position.top : position.scrollTop,
    behavior: "instant",
  });
}
const WIDE_VIEW_KEY = "doxen:wide-view";
function wideViewPreferred() {
  try { return sessionStorage.getItem(WIDE_VIEW_KEY) === "1"; } catch { return false; }
}
function syncWidePanels() {
  const collapsed =
    !document.body.classList.contains("api-page") &&
    document.body.classList.contains("is-wide-view") &&
    document.documentElement.clientWidth < 1952;
  document.body.classList.toggle("is-wide-collapsed", collapsed);
  closeWideNav();
}
let readingPosition;
window.addEventListener("scroll", () => { readingPosition = captureReadingPosition(); }, { passive: true });
window.addEventListener("resize", () => {
  const position = readingPosition;
  syncWidePanels();
  if (document.body.classList.contains("is-wide-view") && position) restoreReadingPosition(position);
  readingPosition = captureReadingPosition();
});
function toggleWideView(control) {
  const position = captureReadingPosition();
  const enabled = document.body.classList.toggle("is-wide-view");
  try { sessionStorage.setItem(WIDE_VIEW_KEY, enabled ? "1" : "0"); } catch {}
  syncWidePanels();
  control.setAttribute("aria-checked", String(enabled));
  restoreReadingPosition(position);
  readingPosition = captureReadingPosition();
}

function clearMarks(root, selector = "mark[data-hit]") {
  for (const mark of root.querySelectorAll(selector))
    mark.replaceWith(document.createTextNode(mark.textContent));
  root.normalize();
}

function highlight(root, query, tableSearch = false) {
  clearMarks(root, tableSearch ? "mark[data-table-hit]" : "mark[data-hit]");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return node.parentElement.closest(".section-tools, pre, .diagram, script, style, [hidden]")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const hits = [];
  for (const node of nodes) {
    const ranges = matchRanges(node.textContent, query);
    if (!ranges.length) continue;
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const [start, end] of ranges) {
      fragment.append(
        document.createTextNode(node.textContent.slice(offset, start)),
      );
      const mark = el("mark", node.textContent.slice(start, end));
      mark.dataset.hit = "";
      if (tableSearch) mark.dataset.tableHit = "";
      fragment.append(mark);
      hits.push(mark);
      offset = end;
    }
    fragment.append(document.createTextNode(node.textContent.slice(offset)));
    node.replaceWith(fragment);
  }
  return hits;
}

function attachTableSearches(article = $("#article")) {
  const labels = new Map();
  for (const section of article.querySelectorAll(".search-section")) {
    labels.set(section, section.querySelector(".section-tools label")?.textContent);
    section.querySelector(".section-tools")?.remove();
  }
  let heading = current?.title || "";
  let index = 0;
  for (const node of article.querySelectorAll("h1, h2, h3, h4, h5, h6, table")) {
    if (node.tagName !== "TABLE") {
      heading = node.textContent;
      continue;
    }
    const table = node;
    if (table.closest(".table-scroll")) continue;
    for (const cell of table.querySelectorAll("th, td")) {
      if (cell.textContent.trim().length <= 12 && !cell.querySelector("br, img"))
        cell.classList.add("table-compact-cell");
    }
    const tools = el("div", undefined, "section-tools");
    const id = `table-search-${index++}`;
    const label = el(
      "label",
      labels.get(table.closest(".search-section")) || `${heading} 표 검색`,
    );
    label.htmlFor = id;
    const input = el("input");
    input.id = id;
    input.type = "search";
    input.dataset.tableSearch = "";
    input.placeholder = "표 안에서 검색";
    const rows = [...table.querySelectorAll("tbody tr")];
    input.oninput = () => {
      clearMarks(table, "mark[data-table-hit]");
      for (const row of rows) {
        row.hidden = !matchesRow(
          [...row.cells].map((cell) => cell.textContent).join(" "),
          input.value,
        );
        if (!row.hidden && input.value.trim()) highlight(row, input.value, true);
      }
    };
    tools.append(label, input);
    const scroll = el("div", undefined, "table-scroll");
    table.before(tools, scroll);
    scroll.append(table);
  }
}

const EXPAND_ALL_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 9 5-5 5 5"/><path d="m7 15 5 5 5-5"/></svg>';
const COLLAPSE_ALL_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/></svg>';

function syncFolderToggle() {
  const button = $("#toggle-all-folders");
  if (!button) return;
  const groups = [...$("#documents").querySelectorAll("details.folder-group")];
  button.hidden = !groups.length;
  if (!groups.length) return;
  const allOpen = groups.every((group) => group.open);
  const label = allOpen ? "전체 접기" : "전체 펼치기";
  button.setAttribute("aria-label", `폴더 ${label}`);
  button.title = label;
  button.setAttribute("aria-pressed", String(allOpen));
  button.innerHTML = allOpen ? COLLAPSE_ALL_ICON : EXPAND_ALL_ICON;
}

function renderNavigation(folderPath) {
  $(".sidebar .eyebrow").textContent = site.tabs.find(
    (tab) => tab.slug === activeTab,
  ).title;
  $("#tabs").replaceChildren();
  for (const tab of site.tabs) {
    const first = tabHome(tab.slug);
    const link = el("a", tab.title, tab.slug === activeTab ? "active" : "");
    link.href = first ? route(first.id) : route(`${tab.slug}/`);
    if (tab.slug === activeTab) link.setAttribute("aria-current", "page");
    $("#tabs").append(link);
  }
  unmountNavIndicator();
  $("#documents").replaceChildren();
  const folders = new Map();
  for (const doc of site.documents.filter((item) => item.tab === activeTab)) {
    let parent = $("#documents");
    let key = "";
    const parts = doc.path.split("/").slice(0, -1);
    for (let depth = 0; depth < parts.length; depth++) {
      const part = parts[depth];
      key += `${part}/`;
      if (!folders.has(key)) {
        const folderKey = `${activeTab}/${key}`;
        if ((current?.path || folderPath || "").startsWith(key)) {
          openFolders.add(folderKey);
        }
        const group = el("details", undefined, "folder-group");
        group.open = openFolders.has(folderKey);
        group.addEventListener("toggle", () => {
          if (group.open) openFolders.add(folderKey);
          else openFolders.delete(folderKey);
          syncFolderToggle();
        });
        const summary = el("summary");
        summary.style.setProperty("--nav-depth", String(depth));
        const link = el("a", part, key === folderPath ? "selected" : "");
        link.href = route(`${activeTab}/${key}`);
        link.dataset.navDepth = String(depth);
        link.style.setProperty("--nav-depth", String(depth));
        if (key === folderPath) link.setAttribute("aria-current", "page");
        summary.append(link);
        group.append(summary);
        const children = el("div", undefined, "folder-children");
        group.append(children);
        parent.append(group);
        folders.set(key, children);
      }
      parent = folders.get(key);
    }
    const link = el("a", doc.title, doc.id === current?.id ? "selected" : "");
    link.href = route(doc.id);
    link.dataset.navDepth = String(parts.length);
    link.style.setProperty("--nav-depth", String(parts.length));
    if (doc.id === current?.id) link.setAttribute("aria-current", "page");
    parent.append(link);
  }
  mountNavIndicator($("#documents"), { tab: activeTab });
  syncFolderToggle();
  const folderToggle = $("#toggle-all-folders");
  if (folderToggle) {
    folderToggle.onclick = () => {
      const groups = [...$("#documents").querySelectorAll("details.folder-group")];
      if (!groups.length) return;
      const nextOpen = !groups.every((group) => group.open);
      for (const group of groups) {
        group.open = nextOpen;
      }
      syncFolderToggle();
    };
  }
}

function renderBreadcrumb(parts = [], currentItem) {
  const tab = site.tabs.find((item) => item.slug === activeTab);
  const first = tabHome(activeTab);
  const items = [
    { title: tab.title, id: first?.id || `${activeTab}/` },
    ...parts.map((title, index) => ({
      title,
      id: `${activeTab}/${parts.slice(0, index + 1).join("/")}/`,
    })),
  ];
  if (currentItem) items.push(currentItem);
  const list = el("ol");
  for (const item of items) {
    const entry = el("li");
    const link = el("a", item.title);
    link.href = route(item.id);
    if (item === currentItem) link.setAttribute("aria-current", "page");
    entry.append(link);
    list.append(entry);
  }
  $("#breadcrumb").replaceChildren(list);
}

function renderFolder(folderPath) {
  const title = folderPath.split("/").at(-2);
  document.title = `${title} · ${site.title}`;
  renderBreadcrumb(folderPath.split("/").slice(0, -2), {
    title,
    id: `${activeTab}/${folderPath}`,
  });
  const cards = el("nav", undefined, "folder-cards");
  cards.setAttribute("aria-label", "하위 폴더 및 문서");
  const children = new Map();
  for (const doc of site.documents.filter(
    (item) => item.tab === activeTab && item.path.startsWith(folderPath),
  )) {
    const relative = doc.path.slice(folderPath.length);
    const nested = relative.includes("/");
    const name = relative.split("/")[0];
    const id = nested ? `${activeTab}/${folderPath}${name}/` : doc.id;
    if (!children.has(id)) children.set(id, nested ? name : doc.title);
  }
  for (const [id, name] of children) {
    const link = el("a", name);
    link.href = route(id);
    cards.append(link);
  }
  $("#article").replaceChildren(el("h1", title), cards);
  pendingQuery = "";
  window.scrollTo(0, 0);
}

const columnLetter = (index) => {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};
const ROW_HEAD = 46;
const COL_HEAD = 26;

function prepareSheet(sheet) {
  const source = Array.isArray(sheet.data) ? sheet.data : [];
  const columns = Math.max(1, ...source.map((row) => row.length));
  const rows = (source.length ? source : [[]]).map((row) =>
    Array.from({ length: columns }, (_, c) => row[c] ?? null),
  );
  const widths = Array.from({ length: columns }, (_, c) => {
    let longest = 0;
    for (const row of rows.slice(0, 200)) {
      for (const line of String(row[c] ?? "").split("\n")) {
        let width = 0;
        for (const char of line) width += /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(char) ? 14 : 8;
        longest = Math.max(longest, width);
      }
    }
    return Math.min(340, Math.max(72, longest + 24));
  });
  return { name: String(sheet.sheet ?? ""), rows, widths };
}

function spreadsheetViewer(doc, rawSheets) {
  const sheets = (rawSheets.length ? rawSheets : [{ sheet: "Sheet1", data: [] }]).map(prepareSheet);
  const selection = sheets.map((sheet) => ({ r: sheet.rows.length > 1 ? 1 : 0, c: 0 }));
  const state = { sheet: 0, wrap: false, full: false, query: "", matches: [], matchIndex: -1, expanded: null };
  const button = (text, className, title) => {
    const node = el("button", text, className);
    node.type = "button";
    if (title) node.title = title;
    return node;
  };

  const viewer = el("div", undefined, "sheet-viewer");
  const toolbar = el("div", undefined, "sheet-toolbar");
  const finder = el("label", undefined, "sheet-find");
  const findInput = el("input");
  findInput.type = "search";
  findInput.placeholder = "시트에서 찾기 (Enter: 다음)";
  findInput.setAttribute("aria-label", "시트에서 찾기");
  const matchLabel = el("span", "", "sheet-find-count");
  matchLabel.setAttribute("aria-live", "polite");
  finder.append(el("span", undefined, "sheet-find-icon"), findInput, matchLabel);
  const wrapButton = button("텍스트 줄바꿈", "sheet-button");
  wrapButton.setAttribute("aria-pressed", "false");
  const fullButton = button(undefined, "sheet-full-button", "펼치기");
  fullButton.setAttribute("aria-label", "펼치기");
  fullButton.setAttribute("aria-pressed", "false");
  fullButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3h7v7M21 3l-7 7M10 21H3v-7M3 21l7-7"/></svg>';
  const download = el("a", "다운로드", "sheet-download");
  download.href = doc.spreadsheet.file;
  download.download = doc.title;
  download.setAttribute("aria-label", "엑셀 파일 다운로드");
  toolbar.append(fullButton, finder, el("span", undefined, "sheet-spacer"), wrapButton, download);

  const formula = el("div", undefined, "sheet-formula");
  const nameBox = el("div", "", "sheet-name-box");
  const formulaValue = el("div", "", "sheet-formula-value");
  formula.append(nameBox, el("div", "fx", "sheet-fx"), formulaValue);

  const grid = el("div", undefined, "sheet-grid spreadsheet-table");
  grid.tabIndex = 0;
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label", `${doc.title} 시트`);

  const footer = el("div", undefined, "sheet-footer");
  const arrows = el("div", undefined, "sheet-arrows");
  const prev = button("‹", "sheet-arrow", "이전 시트 (Ctrl+PgUp)");
  const next = button("›", "sheet-arrow", "다음 시트 (Ctrl+PgDn)");
  prev.setAttribute("aria-label", "이전 시트");
  next.setAttribute("aria-label", "다음 시트");
  arrows.append(prev, next);
  const tabs = el("div", undefined, "sheet-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "시트 선택");
  const status = el("div", undefined, "sheet-status");
  const statusMessage = el("span", "");
  statusMessage.setAttribute("aria-live", "polite");
  const dims = el("span", "");
  status.append(statusMessage, dims);
  footer.append(arrows, tabs, status);
  viewer.append(toolbar, formula, grid, footer);

  const tabButtons = sheets.map((sheet, i) => {
    const tab = button(undefined, "sheet-tab");
    tab.setAttribute("role", "tab");
    tab.append(el("span", sheet.name), el("span", String(Math.max(0, sheet.rows.length - 1)), "sheet-tab-count"));
    tab.onclick = () => goSheet(i);
    tabs.append(tab);
    return tab;
  });

  let cells = [];
  let colHeads = [];
  let rowHeads = [];
  let cols = [];
  let table;

  const cellValue = (r, c) => {
    const value = sheets[state.sheet].rows[r]?.[c];
    return value == null ? "" : String(value);
  };

  function updateFormula() {
    const { r, c } = selection[state.sheet];
    nameBox.textContent = `${columnLetter(c)}${r + 1}`;
    formulaValue.textContent = cellValue(r, c) || " ";
  }

  function scrollToCell({ r, c }) {
    const cell = cells[r]?.[c];
    if (!cell) return;
    const top = COL_HEAD + (r > 0 ? cells[0][0].offsetHeight : 0);
    if (cell.offsetLeft - ROW_HEAD < grid.scrollLeft) grid.scrollLeft = cell.offsetLeft - ROW_HEAD;
    else if (cell.offsetLeft + cell.offsetWidth > grid.scrollLeft + grid.clientWidth)
      grid.scrollLeft = cell.offsetLeft + cell.offsetWidth - grid.clientWidth;
    if (r === 0) return;
    if (cell.offsetTop - top < grid.scrollTop) grid.scrollTop = cell.offsetTop - top;
    else if (cell.offsetTop + cell.offsetHeight > grid.scrollTop + grid.clientHeight)
      grid.scrollTop = cell.offsetTop + cell.offsetHeight - grid.clientHeight;
  }

  function mark(on) {
    const { r, c } = selection[state.sheet];
    cells[r]?.[c]?.classList.toggle("is-selected", on);
    cells[r]?.[c]?.setAttribute("aria-selected", String(on));
    colHeads[c]?.classList.toggle("is-active", on);
    rowHeads[r]?.classList.toggle("is-active", on);
  }

  function select(r, c, { scroll = true } = {}) {
    mark(false);
    if (state.expanded) {
      cells[state.expanded.r]?.[state.expanded.c]?.classList.remove("is-expanded");
      state.expanded = null;
    }
    selection[state.sheet] = { r, c };
    mark(true);
    statusMessage.textContent = "";
    updateFormula();
    if (scroll) scrollToCell({ r, c });
  }

  function paintMatches() {
    for (const row of cells) for (const cell of row) cell.classList.remove("is-match", "is-current-match");
    const query = state.query.trim().toLocaleLowerCase();
    state.matches = [];
    if (query) {
      for (const [r, row] of sheets[state.sheet].rows.entries())
        for (const [c, value] of row.entries())
          if (String(value ?? "").toLocaleLowerCase().includes(query)) {
            state.matches.push({ r, c });
            cells[r][c].classList.add("is-match");
          }
    }
    const current = state.matches[state.matchIndex];
    if (current) cells[current.r][current.c].classList.add("is-current-match");
    matchLabel.textContent = query
      ? state.matches.length
        ? `${state.matchIndex >= 0 ? state.matchIndex + 1 : 0}/${state.matches.length}`
        : "0건"
      : "";
  }

  function buildGrid() {
    const sheet = sheets[state.sheet];
    table = el("table");
    const colgroup = el("colgroup");
    colgroup.append(Object.assign(el("col"), { style: `width:${ROW_HEAD}px` }));
    cols = sheet.widths.map((width) => {
      const col = el("col");
      col.style.width = `${width}px`;
      colgroup.append(col);
      return col;
    });
    const head = el("thead");
    const headRow = el("tr");
    headRow.append(el("th", "", "sheet-corner"));
    colHeads = sheet.widths.map((_, c) => {
      const th = el("th", columnLetter(c), "sheet-col-head");
      th.scope = "col";
      const handle = el("span", undefined, "sheet-resize");
      handle.setAttribute("aria-hidden", "true");
      handle.onpointerdown = (event) => startResize(event, c);
      th.append(handle);
      headRow.append(th);
      return th;
    });
    head.append(headRow);
    const body = el("tbody");
    rowHeads = [];
    cells = sheet.rows.map((row, r) => {
      const tr = el("tr");
      const number = el("th", String(r + 1), "sheet-row-head");
      number.scope = "row";
      rowHeads.push(number);
      tr.append(number);
      const rowCells = row.map((value, c) => {
        const td = el("td");
        td.dataset.cell = `${r}-${c}`;
        td.setAttribute("role", "gridcell");
        if (typeof value === "number") td.classList.add("is-number");
        td.append(el("div", value == null ? "" : String(value)));
        tr.append(td);
        return td;
      });
      if (r === 0) tr.classList.add("sheet-header-row");
      body.append(tr);
      return rowCells;
    });
    table.append(colgroup, head, body);
    updateWidth();
    grid.replaceChildren(table);
    grid.scrollTop = 0;
    grid.scrollLeft = 0;
    mark(true);
    updateFormula();
    paintMatches();
    dims.textContent = `${Math.max(0, sheet.rows.length - 1)}행 × ${sheet.widths.length}열`;
    for (const [i, tab] of tabButtons.entries()) {
      tab.classList.toggle("is-active", i === state.sheet);
      tab.setAttribute("aria-selected", String(i === state.sheet));
    }
    tabButtons[state.sheet]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function updateWidth() {
    table.style.width = `${ROW_HEAD + sheets[state.sheet].widths.reduce((a, b) => a + b, 0)}px`;
  }

  function startResize(event, c) {
    event.preventDefault();
    event.stopPropagation();
    const widths = sheets[state.sheet].widths;
    const x0 = event.clientX;
    const w0 = widths[c];
    const move = (moveEvent) => {
      widths[c] = Math.max(40, Math.round(w0 + moveEvent.clientX - x0));
      cols[c].style.width = `${widths[c]}px`;
      updateWidth();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      viewer.classList.remove("is-resizing");
    };
    viewer.classList.add("is-resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function goSheet(index) {
    state.sheet = (index + sheets.length) % sheets.length;
    state.matchIndex = -1;
    state.expanded = null;
    statusMessage.textContent = "";
    buildGrid();
  }

  function setFull(full) {
    state.full = full;
    viewer.classList.toggle("is-full", full);
    document.body.classList.toggle("sheet-fullscreen", full);
    const label = full ? "좁히기" : "펼치기";
    fullButton.title = label;
    fullButton.setAttribute("aria-label", label);
    fullButton.querySelector("path").setAttribute("d", full
      ? "M14 4v6h6M14 10l7-7M10 20v-6H4M10 14l-7 7"
      : "M14 3h7v7M21 3l-7 7M10 21H3v-7M3 21l7-7");
    fullButton.setAttribute("aria-pressed", String(full));
  }

  grid.addEventListener("pointerdown", (event) => {
    const cell = event.target.closest("td[data-cell]");
    if (!cell) return;
    const [r, c] = cell.dataset.cell.split("-").map(Number);
    select(r, c, { scroll: false });
    setTimeout(() => grid.focus({ preventScroll: true }));
  });
  grid.addEventListener("dblclick", (event) => {
    const cell = event.target.closest("td[data-cell]");
    if (!cell) return;
    const [r, c] = cell.dataset.cell.split("-").map(Number);
    const same = state.expanded?.r === r && state.expanded?.c === c;
    if (state.expanded) cells[state.expanded.r][state.expanded.c].classList.remove("is-expanded");
    state.expanded = same ? null : { r, c };
    cell.classList.toggle("is-expanded", !same);
  });
  grid.addEventListener("keydown", (event) => {
    const rows = sheets[state.sheet].rows;
    const { r, c } = selection[state.sheet];
    const lastRow = rows.length - 1;
    const lastCol = rows[0].length - 1;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && (event.key === "PageUp" || event.key === "PageDown")) {
      event.preventDefault();
      goSheet(state.sheet + (event.key === "PageUp" ? -1 : 1));
      return;
    }
    if (mod && event.key.toLowerCase() === "c" && !getSelection()?.toString()) {
      event.preventDefault();
      navigator.clipboard?.writeText(cellValue(r, c)).then(
        () => (statusMessage.textContent = `${columnLetter(c)}${r + 1} 복사됨`),
        () => (statusMessage.textContent = "복사하지 못했습니다"),
      );
      return;
    }
    if (event.key === "Escape" && state.full) {
      event.preventDefault();
      setFull(false);
      return;
    }
    const move = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      Enter: [event.shiftKey ? -1 : 1, 0],
      Tab: [0, event.shiftKey ? -1 : 1],
    }[event.key];
    const clamp = (value, max) => Math.min(max, Math.max(0, value));
    if (move) {
      event.preventDefault();
      const nr = mod && move[0] ? (move[0] > 0 ? lastRow : 0) : clamp(r + move[0], lastRow);
      const nc = mod && move[1] ? (move[1] > 0 ? lastCol : 0) : clamp(c + move[1], lastCol);
      select(nr, nc);
    } else if (event.key === "Home") {
      event.preventDefault();
      select(mod ? 0 : r, 0);
    } else if (event.key === "End") {
      event.preventDefault();
      select(mod ? lastRow : r, lastCol);
    }
  });
  findInput.addEventListener("input", () => {
    state.query = findInput.value;
    state.matchIndex = -1;
    paintMatches();
  });
  findInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.full) return setFull(false);
    if (event.key !== "Enter" || !state.matches.length) return;
    event.preventDefault();
    const count = state.matches.length;
    state.matchIndex = (state.matchIndex + (event.shiftKey ? -1 : 1) + count) % count;
    paintMatches();
    const { r, c } = state.matches[state.matchIndex];
    select(r, c);
  });
  wrapButton.onclick = () => {
    state.wrap = !state.wrap;
    viewer.classList.toggle("is-wrapped", state.wrap);
    wrapButton.setAttribute("aria-pressed", String(state.wrap));
  };
  fullButton.onclick = () => setFull(!state.full);
  prev.onclick = () => goSheet(state.sheet - 1);
  next.onclick = () => goSheet(state.sheet + 1);

  buildGrid();
  return viewer;
}

function renderModified(doc) {
  if (!doc.modified?.date) return;
  const date = new Date(doc.modified.date);
  if (Number.isNaN(date.getTime())) return;
  const label = `최종 수정 ${date.toLocaleDateString("ko-KR")}${doc.modified.author ? ` · ${doc.modified.author}` : ""}`;
  const metadata = el("p", label, "document-modified");
  $("#article h1").after(metadata);
}

async function renderSpreadsheet(doc) {
  const article = $("#article");
  const content = el("p", "엑셀 파일을 불러오는 중입니다.", "sheet-message");
  article.replaceChildren(el("h1", doc.title), content);
  renderModified(doc);
  try {
    const response = await fetch(doc.spreadsheet.data);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const sheets = await response.json();
    if (current !== doc) return;
    content.replaceWith(
      spreadsheetViewer(doc, sheets),
      el(
        "p",
        "방향키로 셀 이동 · 더블클릭 또는 줄바꿈으로 전체 내용 보기 · 열 경계 드래그로 너비 조절 · Ctrl+C 셀 복사",
        "sheet-hint",
      ),
    );
  } catch {
    if (current === doc) content.textContent = "엑셀 파일을 불러오지 못했습니다.";
  }
}

let cachedOpenApiJson = null;

function mountApiActions(doc) {
  const actions = el("details", undefined, "document-actions");
  const toggle = el("summary");
  toggle.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>';
  toggle.setAttribute("aria-label", "API 액션 더보기");
  const menu = el("div", undefined, "document-actions-menu");
  const icon = (paths) =>
    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

  const download = el("a", undefined, "document-download");
  download.href = "./api-reference/openapi.json";
  download.download = "openapi.json";
  download.setAttribute("aria-label", "OpenAPI 명세 다운로드");
  download.innerHTML = `${icon('<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>')}<span>OpenAPI 명세 다운로드</span>`;

  const copySpec = el("button", undefined, "document-copy-openapi");
  copySpec.type = "button";
  copySpec.setAttribute("aria-label", "OpenAPI JSON 복사");
  copySpec.innerHTML = `${icon('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>')}<span>OpenAPI JSON 복사</span>`;
  let copyTimer = 0;
  const resetCopySpec = () => {
    clearTimeout(copyTimer);
    copySpec.querySelector("span").textContent = "OpenAPI JSON 복사";
  };
  copySpec.onclick = async () => {
    clearTimeout(copyTimer);
    try {
      if (typeof cachedOpenApiJson !== "string") {
        const res = await fetch("./api-reference/openapi.json");
        if (!res.ok) throw new Error("openapi fetch failed");
        cachedOpenApiJson = await res.text();
      }
      await navigator.clipboard.writeText(cachedOpenApiJson);
      copySpec.querySelector("span").textContent = "복사됨";
    } catch {
      copySpec.querySelector("span").textContent = "복사 실패";
    }
    copyTimer = window.setTimeout(resetCopySpec, 1600);
  };

  const share = el("button");
  share.type = "button";
  share.innerHTML = `${icon('<path d="M10 13a5 5 0 0 0 7.1 0l2.1-2.1a5 5 0 0 0-7.1-7.1L11 5"/><path d="M14 11a5 5 0 0 0-7.1 0L4.8 13.1a5 5 0 0 0 7.1 7.1L13 19"/>')}<span>공유하기</span>`;
  share.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      share.querySelector("span").textContent = "링크가 복사되었습니다";
    } catch {
      share.querySelector("span").textContent = "링크 복사에 실패했습니다";
    }
  };

  const wideView = el("button", undefined, "document-wide-view");
  wideView.type = "button";
  wideView.setAttribute("role", "switch");
  wideView.setAttribute("aria-checked", String(document.body.classList.contains("is-wide-view")));
  wideView.innerHTML = `${icon('<path d="M3 12h18M7 8l-4 4 4 4m10-8 4 4-4 4"/>')}<span>화면 너비에 맞추기</span><span class="wide-view-switch" aria-hidden="true"></span>`;
  wideView.onclick = () => {
    if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      toggleWideView(wideView);
      return;
    }
    document.startViewTransition(() => {
      if (wideView.isConnected) toggleWideView(wideView);
    });
  };

  actions.addEventListener("toggle", () => {
    if (!actions.open) {
      resetCopySpec();
      share.querySelector("span").textContent = "공유하기";
    }
  });

  const divider = el("div", undefined, "document-actions-divider");
  divider.setAttribute("role", "separator");

  const consoleUrl = doc.apiConsole?.url || "";
  const consoleLabel = doc.apiConsole?.label || "API 콘솔 바로가기";
  const apiConsole = consoleUrl ? el("a") : el("button");
  if (consoleUrl) {
    apiConsole.href = consoleUrl;
    apiConsole.target = "_blank";
    apiConsole.rel = "noopener noreferrer";
  } else {
    apiConsole.type = "button";
    apiConsole.disabled = true;
    apiConsole.title = "API 콘솔 주소가 설정되지 않았습니다";
  }
  apiConsole.className = "document-api-console";
  apiConsole.innerHTML = icon('<path d="M14 4h6v6M10 14 20 4"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/>');
  apiConsole.append(el("span", consoleLabel));

  const githubUrl = site.repository || "";
  const github = githubUrl ? el("a") : el("button");
  if (githubUrl) {
    github.href = githubUrl;
    github.target = "_blank";
    github.rel = "noopener noreferrer";
  } else {
    github.type = "button";
    github.disabled = true;
    github.title = "GitHub 저장소가 설정되지 않았습니다";
  }
  github.className = "document-github";
  github.innerHTML = `${icon('<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10M18 8a7 7 0 0 1-7 7H6"/>')}<span>GitHub 저장소 바로가기</span>`;

  menu.append(download, copySpec, share, wideView, divider, apiConsole, github);
  actions.append(toggle, menu);
  $("#header-document-actions").append(actions);
}

function render() {
  let id, anchor, commentId;
  try {
    [id, anchor, commentId] = location.hash.slice(2).split("/").map(decodeURIComponent);
    if (anchor !== 'comment') commentId = undefined;
    if (commentId) anchor = undefined;
  } catch {
    id = "invalid";
  }
  let nextCurrent = id
    ? (id === site.home?.id ? site.home : site.documents.find((doc) => doc.id === id))
    : (site.home || tabHome(site.tabs[0].slug));
  const nextActiveTab =
    nextCurrent?.tab ||
    site.tabs.find((tab) => id?.startsWith(`${tab.slug}/`))?.slug ||
    site.tabs[0].slug;
  const folderPath = !nextCurrent && id?.startsWith(`${nextActiveTab}/`) && id.endsWith("/")
    ? id.slice(nextActiveTab.length + 1)
    : null;
  if (folderPath) nextCurrent = folderReadme(nextActiveTab, folderPath);

  // 같은 문서 안에서 목차/앵커만 이동할 때는 본문과 목차 DOM을 파괴·재생성하지 않고 부드럽게 스크롤만 한다.
  if (
    nextCurrent &&
    nextCurrent === current &&
    !nextCurrent.spreadsheet &&
    !nextCurrent.apiReference &&
    !commentId &&
    !pendingQuery &&
    $("#article").dataset.commentDocument === nextCurrent.id
  ) {
    releaseAnchor?.();
    if (wideNav?.panel?.id !== "document-sidebar") closeWideNav();
    $('#compact-toc-links').hidden = true;
    $('#compact-toc-toggle').setAttribute('aria-expanded', 'false');
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const behavior = reduce ? "auto" : "smooth";
    if (anchor) {
      const heading = [...$("#article").querySelectorAll("[id]")].find(
        (node) => node.id === anchor,
      );
      heading?.scrollIntoView({ behavior, block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior });
    }
    $("#content").focus({ preventScroll: true });
    window.dispatchEvent(new Event("scroll"));
    return;
  }

  releaseAnchor?.();
  closeImageLightbox();
  unmountTocIndicator();
  unmountFigmaPanel();
  unmountDocDiff();
  $("#header-document-actions").replaceChildren();
  closeWideNav();
  $(".wide-nav-right").hidden = true;
  document.body.classList.remove('has-comments', 'comment-card-open');
  $('#article').commentLaneObserver?.disconnect();
  $('#article').commentDismissController?.abort();
  $('.compact-toc').hidden = true;
  $('#compact-toc-links').hidden = true;
  $('#compact-toc-toggle').setAttribute('aria-expanded', 'false');
  current = nextCurrent;
  activeTab = nextActiveTab;
  const isFolder = folderPath && site.documents.some(
    (doc) => doc.tab === activeTab && doc.path.startsWith(folderPath),
  );
  $("#article").dataset.commentDocument = "";
  document.body.classList.toggle("is-spreadsheet", Boolean(current?.spreadsheet));
  document.body.classList.remove("sheet-fullscreen");
  document.body.classList.toggle("api-page", Boolean(current?.apiReference));
  // 화면 너비 맞추기는 탭(sessionStorage) 안에서 문서를 옮겨도 유지한다.
  const wideAllowed = !((!current && !isFolder) || current?.spreadsheet);
  if (document.body.classList.toggle("is-wide-view", wideAllowed && wideViewPreferred())) syncWidePanels();
  else document.body.classList.remove("is-wide-collapsed");
  renderNavigation(isFolder ? folderPath : null);
  $("#toc").replaceChildren();
  $("#pagination").replaceChildren();
  $(".toc").hidden = !current;
  $("#pagination").hidden = !current || current === site.home;
  if (isFolder && !current) {
    renderFolder(folderPath);
    return;
  }
  if (!current) {
    $("#article").replaceChildren(
      el(
        "h1",
        id?.endsWith("/") || !id
          ? "아직 문서가 없습니다"
          : "문서를 찾을 수 없습니다",
      ),
      el(
        "p",
        "설정된 폴더에 Markdown 파일을 추가하거나 왼쪽 목록에서 문서를 선택하세요.",
      ),
    );
    renderBreadcrumb();
    return;
  }
  document.title = `${current.title} · ${site.title}`;
  if (current === site.home) $("#breadcrumb").replaceChildren();
  else renderBreadcrumb(current.path.split("/").slice(0, folderPath ? -2 : -1), {
    title: folderPath ? folderPath.split("/").at(-2) : current.path.split("/").at(-1).replace(/\.md$/i, ""),
    id: folderPath ? id : current.id,
  });
  if (current.spreadsheet) {
    $(".toc").hidden = true;
    $("#pagination").hidden = true;
    renderSpreadsheet(current);
    window.scrollTo(0, 0);
    return;
  }
  if (current.apiReference) {
    $(".toc").hidden = true;
    $("#pagination").hidden = true;
    mountApiActions(current);
    const activeTabTitle = site.tabs.find((tab) => tab.slug === activeTab)?.title || "API";
    renderApiReference(current, anchor, activeTabTitle);
    return;
  }
  $("#article").dataset.commentDocument = current.id;
  $("#article").innerHTML = current.html;
  if (!$("#article h1")) $("#article").prepend(el("h1", current.title));
  renderModified(current);
  {
    const heading = $("#article h1");
    const title = el("div", undefined, "document-title");
    heading.before(title);
    title.append(heading);
    const actions = el("details", undefined, "document-actions");
    const toggle = el("summary");
    toggle.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>';
    toggle.setAttribute("aria-label", "문서 액션 더보기");
    const menu = el("div", undefined, "document-actions-menu");
    const icon = (paths) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
    const allComments = el("button");
    allComments.type = "button"; allComments.id = "show-all-comments"; allComments.disabled = true;
    allComments.title = "댓글을 사용할 수 없습니다";
    allComments.innerHTML = `${icon('<path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5H4l2.6-3.5A8.5 8.5 0 1 1 20.5 11.5Z"/>')}<span>댓글 모두 보기</span>`;
    const share = el("button"); share.type = "button";
    share.innerHTML = `${icon('<path d="M10 13a5 5 0 0 0 7.1 0l2.1-2.1a5 5 0 0 0-7.1-7.1L11 5"/><path d="M14 11a5 5 0 0 0-7.1 0L4.8 13.1a5 5 0 0 0 7.1 7.1L13 19"/>')}<span>공유하기</span>`;
    share.onclick = async () => {
      try { await navigator.clipboard.writeText(location.href); share.querySelector('span').textContent = '링크가 복사되었습니다'; }
      catch { share.querySelector('span').textContent = '링크 복사에 실패했습니다'; }
    };
    actions.addEventListener('toggle', () => { if (!actions.open) share.querySelector('span').textContent = '공유하기'; });
    const githubUrl = current.modified?.diffUrl || site.repository;
    const github = githubUrl ? el("a") : el("button");
    if (githubUrl) { github.href = githubUrl; github.target = "_blank"; github.rel = "noopener noreferrer"; }
    else { github.type = "button"; github.disabled = true; github.title = "GitHub 저장소가 설정되지 않았습니다"; }
    github.className = "document-github";
    github.innerHTML = `${icon('<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10M18 8a7 7 0 0 1-7 7H6"/>')}<span>GitHub 저장소 바로가기</span>`;
    if (current.markdown) {
      const copyMd = el("button", undefined, "document-copy-markdown");
      copyMd.type = "button";
      copyMd.setAttribute("aria-label", "Markdown 복사");
      copyMd.innerHTML = `<span class="copy-md-icon-stack" aria-hidden="true"><svg class="icon-copy" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><svg class="icon-check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span><span class="copy-md-label">Markdown 복사</span>`;
      const copyLabel = copyMd.querySelector(".copy-md-label");
      let copyTimer = 0;
      const resetCopyMd = () => {
        clearTimeout(copyTimer);
        copyMd.classList.remove("is-copied");
        copyMd.setAttribute("aria-label", "Markdown 복사");
        copyLabel.textContent = "Markdown 복사";
      };
      copyMd.onclick = async () => {
        clearTimeout(copyTimer);
        try {
          await copyMarkdownSource(current.markdown);
          copyMd.classList.add("is-copied");
          copyMd.setAttribute("aria-label", "복사됨");
          copyLabel.textContent = "복사됨";
        } catch {
          copyMd.classList.remove("is-copied");
          copyLabel.textContent = "복사 실패";
        }
        copyTimer = window.setTimeout(resetCopyMd, 1600);
      };
      actions.addEventListener("toggle", () => {
        if (!actions.open) resetCopyMd();
      });
      const download = el("a", undefined, "document-download");
      download.href = current.markdown; download.download = current.path.split("/").at(-1);
      download.setAttribute("aria-label", "문서 다운로드");
      download.innerHTML = `${icon('<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>')}<span>문서 다운로드</span>`;
      menu.append(copyMd, download);
    }
    const wideView = el("button", undefined, "document-wide-view");
    wideView.type = "button";
    wideView.setAttribute("role", "switch");
    wideView.setAttribute("aria-checked", String(document.body.classList.contains("is-wide-view")));
    wideView.innerHTML = `${icon('<path d="M3 12h18M7 8l-4 4 4 4m10-8 4 4-4 4"/>')}<span>화면 너비에 맞추기</span><span class="wide-view-switch" aria-hidden="true"></span>`;
    wideView.onclick = () => {
      if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        toggleWideView(wideView);
        return;
      }
      document.startViewTransition(() => {
        if (wideView.isConnected) toggleWideView(wideView);
      });
    };
    menu.append(allComments, share, wideView);
    const divider = el("div", undefined, "document-actions-divider"); divider.setAttribute("role", "separator");
    menu.append(divider, github);
    actions.append(toggle, menu); $("#header-document-actions").append(actions);
    mountDocDiff(current, $("#article"), $("#header-document-actions"), {
      enhanceContainer(container) {
        for (const section of container.querySelectorAll(".search-section")) {
          const heading = section.querySelector(".section-content")?.firstElementChild;
          if (heading && /^H[2-6]$/.test(heading.tagName)) section.before(heading);
        }
        attachTableSearches(container);
        enhanceCodeBlocks(container);
      },
    });
  }
  for (const heading of $("#article").querySelectorAll("h2, h3, h4, h5, h6")) {
    if (/^version\s*:\s*\S+/i.test(heading.textContent.trim()))
      heading.classList.add("document-version");
  }
  // Existing containers with a leading heading also display the search below it.
  for (const section of document.querySelectorAll(".search-section")) {
    const heading =
      section.querySelector(".section-content")?.firstElementChild;
    if (heading && /^H[2-6]$/.test(heading.tagName)) section.before(heading);
  }
  for (const heading of current.toc.filter((item) => item.level > 1)) {
    const link = el("a", heading.title);
    link.href = route(current.id, heading.anchor);
    const depth = Math.max(0, heading.level - 2);
    link.dataset.tocAnchor = heading.anchor;
    link.dataset.tocDepth = String(depth);
    link.style.setProperty("--toc-depth", String(depth));
    link.style.paddingLeft = `${12 + Math.max(0, heading.level - 2) * 12}px`;
    $("#toc").append(link);
  }
  $(".toc").hidden = !tocLinks().length;
  $(".wide-nav-right").hidden = $(".toc").hidden;
  $(".mini-toc-lines").replaceChildren(...tocLinks().map(() => el("i")));
  updateReadingSection();
  $('#compact-toc-links').replaceChildren(...tocLinks().map((link) => link.cloneNode(true)));
  mountTocIndicator($("#toc"), $("#article"), { docId: current.id });
  requestAnimationFrame(updateTocFades);
  $('.compact-toc').hidden = !tocLinks().length;
  const siblings = site.documents.filter((doc) => doc.tab === activeTab);
  const index = siblings.indexOf(current);
  for (const [label, doc] of [
    ["← 이전 문서", siblings[index - 1]],
    ["다음 문서 →", siblings[index + 1]],
  ]) {
    if (!doc) {
      $("#pagination").append(el("span"));
      continue;
    }
    const link = el("a");
    link.href = route(doc.id);
    link.append(el("small", label), el("strong", doc.title));
    $("#pagination").append(link);
  }
  attachTableSearches();
  enhanceCodeBlocks($("#article"));
  enhanceHeadingAnchors($("#article"), current.id);
  enhanceImageLightbox($("#article"));
  mountFigmaPanel(current, $("#article"), anchor);
  attachComments($("#article"), current.id, commentId);
  const diagrams = [...$("#article").querySelectorAll("pre > code")].filter(
    (code) => code.classList.contains("language-mermaid") ||
      (!code.className && /^\s*sequenceDiagram\b/.test(code.textContent)),
  );
  if (diagrams.length) {
    import("./diagrams.js").then(({ renderDiagrams }) => renderDiagrams(diagrams)).catch(() => {
      // Keep the original code readable if the renderer cannot be loaded.
    });
  }
  if (pendingQuery) {
    highlight($("#article"), pendingQuery);
    pendingQuery = "";
  }
  if (anchor) {
    const heading = [...$("#article").querySelectorAll("[id]")].find(
      (node) => node.id === anchor,
    );
    if (heading) pinAnchor(heading);
  } else window.scrollTo(0, 0);
  updateBackToTop();
}

// 다이어그램·이미지가 늦게 그려져 제목 위 본문 높이가 바뀌어도 제목 위치를 유지한다.
// 사용자가 직접 스크롤하거나 잠시 뒤에는 고정을 푼다.
let releaseAnchor = null;
function pinAnchor(heading) {
  releaseAnchor?.();
  const pin = () => {
    if (heading.isConnected) heading.scrollIntoView({ block: "start" });
  };
  const controller = new AbortController();
  const observer = "ResizeObserver" in window ? new ResizeObserver(pin) : null;
  const timer = setTimeout(() => releaseAnchor?.(), 4000);
  releaseAnchor = () => {
    controller.abort();
    observer?.disconnect();
    clearTimeout(timer);
    releaseAnchor = null;
  };
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
    window.addEventListener(type, () => releaseAnchor?.(), { passive: true, signal: controller.signal });
  observer?.observe($("#article"));
  requestAnimationFrame(pin);
}

let searchTab = null;

function renderResults() {
  const query = $("#global-search").value;
  const results = searchDocuments(searchTab ? site.documents.filter((doc) => doc.tab === searchTab.slug) : site.documents, query);
  $("#clear-search").hidden = !query;
  const suggestions = $("#search-suggestions");
  suggestions.replaceChildren();
  suggestions.hidden = true;
  if (!searchTab && /^#[^ ]*$/.test(query)) {
    const tabs = site.tabs.filter((tab) => tab.title.toLocaleLowerCase().includes(query.slice(1).toLocaleLowerCase()));
    if (tabs.length) {
      suggestions.hidden = false;
      suggestions.append(el("p", "탭으로 범위 지정"));
      for (const tab of tabs) {
        const button = el("button", undefined, "search-suggestion");
        button.type = "button";
        button.append(el("span", `# ${tab.title}`), el("small", `문서 ${site.documents.filter((doc) => doc.tab === tab.slug).length}개`));
        button.onclick = () => selectSearchTab(tab);
        suggestions.append(button);
      }
    }
  }
  $("#search-count").hidden = !suggestions.hidden;
  $("#search-count").textContent = query.trim()
    ? results.length
      ? `${searchTab ? `${searchTab.title} 탭에서 ` : ""}${results.length}개 결과${results.length === 80 ? " (최대 80개 표시)" : ""}`
      : "일치하는 내용이 없습니다."
    : searchTab ? `${searchTab.title} 탭에서 검색합니다.` : "한국어와 영문으로 모든 탭의 내용을 검색합니다.";
  $("#results").replaceChildren();
  if (query.trim() && !results.length && suggestions.hidden) {
    const empty = el("div", undefined, "search-empty");
    empty.append(el("strong", searchTab ? `‘${searchTab.title}’에 ‘${query}’ 결과가 없어요` : `‘${query}’ 검색 결과가 없어요`));
    if (searchTab) {
      const otherCount = searchDocuments(site.documents, query).length;
      empty.append(el("p", `전체 탭에서 ${otherCount}개를 찾았습니다.`));
      const button = el("button", "모든 탭에서 검색");
      button.type = "button";
      button.onclick = clearSearchTab;
      empty.append(button);
    }
    $("#results").append(empty);
  }
  for (const { doc, section } of suggestions.hidden ? results : []) {
    const link = el("a", undefined, "result");
    link.href = route(doc.id, section.anchor);
    const title = el("strong", section.title);
    const ranges = matchRanges(section.text, query);
    const start = Math.max(0, (ranges[0]?.[0] || 0) - 45);
    const snippet = el(
      "p",
      `${start ? "…" : ""}${section.text.slice(start, start + 180)}${section.text.length > start + 180 ? "…" : ""}`,
    );
    link.append(
      el(
        "small",
        `${site.tabs.find((tab) => tab.slug === doc.tab).title} / ${doc.title}`,
      ),
      title,
      snippet,
    );
    highlight(title, query);
    highlight(snippet, query);
    link.onclick = () => {
      pendingQuery = query;
      dialog.close();
      if (location.hash === link.hash) render();
    };
    $("#results").append(link);
  }
}

function selectSearchTab(tab) {
  searchTab = tab;
  $("#global-search").value = "";
  $("#search-tag-label").textContent = `# ${tab.title}`;
  $("#search-tag").hidden = false;
  renderResults();
  $("#global-search").focus();
}
function clearSearchTab() {
  searchTab = null;
  $("#search-tag").hidden = true;
  renderResults();
  $("#global-search").focus();
}
function positionSearch() {
  const rect = $("#content").getBoundingClientRect();
  dialog.style.left = `${rect.left}px`;
  dialog.style.width = `${rect.width}px`;
}
const openSearch = () => {
  if (!site) return;
  positionSearch();
  dialog.showModal();
  $("#global-search").focus();
  renderResults();
};
const closeCompactToc = () => {
  $('#compact-toc-links').hidden = true;
  $('#compact-toc-toggle').setAttribute('aria-expanded', 'false');
};
$('#compact-toc-toggle').onclick = () => {
  const links = $('#compact-toc-links');
  links.hidden = !links.hidden;
  $('#compact-toc-toggle').setAttribute('aria-expanded', String(!links.hidden));
};
$('#compact-toc-links').onclick = (event) => {
  if (event.target.closest('a')) closeCompactToc();
};
document.addEventListener('click', (event) => {
  if (!event.target.closest('.compact-toc')) closeCompactToc();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#compact-toc-links').hidden) {
    closeCompactToc();
    $('#compact-toc-toggle').focus();
  }
});
$("#open-search").onclick = openSearch;
$("#close-search").onclick = () => dialog.close();
$("#clear-search-tag").onclick = clearSearchTab;
$("#clear-search").onclick = () => { $("#global-search").value = ""; renderResults(); $("#global-search").focus(); };
window.addEventListener("resize", () => { if (dialog.open) positionSearch(); });
$("#global-search").oninput = (event) => {
  const input = event.target;
  if (!searchTab && !event.isComposing) {
    const tab = site.tabs.find((item) => input.value.startsWith(`#${item.title} `));
    if (tab) {
      searchTab = tab;
      input.value = input.value.slice(tab.title.length + 2);
      $("#search-tag-label").textContent = `# ${tab.title}`;
      $("#search-tag").hidden = false;
    }
  }
  renderResults();
};
$("#global-search").onkeydown = (event) => {
  if (event.key === "Backspace" && !event.isComposing && searchTab && !event.target.value && event.target.selectionStart === 0) {
    clearSearchTab();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    $("#search-suggestions:not([hidden]) button, #results a")?.focus();
  } else if (event.key === "Enter") $("#search-suggestions:not([hidden]) button, #results a")?.click();
};
$("#results").onkeydown = (event) => {
  if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
  event.preventDefault();
  const links = [...$("#results").children];
  links[
    (links.indexOf(document.activeElement) +
      (event.key === "ArrowDown" ? 1 : -1) +
      links.length) %
      links.length
  ]?.focus();
};
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (!dialog.open) openSearch();
  }
});
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) {
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      dialog.close();
  }
});
function updateReadingSection() {
  const links = tocLinks();
  const available = document.documentElement.scrollHeight - innerHeight;
  let active = 0;
  const headerBottom = $(".site-header").getBoundingClientRect().bottom + 24;
  links.forEach((link, index) => {
    const anchor = decodeURIComponent(link.hash.split("/").at(-1));
    const heading = document.getElementById(anchor);
    // Use the same offset as anchor navigation, including fractional rounding.
    const anchorTop = heading ? parseFloat(getComputedStyle(heading).scrollMarginTop) || 0 : 0;
    if (heading && heading.getBoundingClientRect().top <= Math.max(headerBottom, anchorTop) + 1) active = index;
  });
  if (available > 0 && scrollY >= available - 1) active = links.length - 1;
  links.forEach((link, index) => {
    link.classList.toggle("is-current-section", index === active);
    if (index === active) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
  document.querySelectorAll(".mini-toc-lines i").forEach((line, index) =>
    line.classList.toggle("is-current-section", index === active));
}
window.addEventListener("scroll", updateReadingSection, { passive: true });
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty("--site-header-height", `${entry.target.getBoundingClientRect().height}px`);
  updateReadingSection();
}).observe($(".site-header"));

const updateTocFades = () => {
  const toc = $('#toc');
  const frame = $('.toc-frame');
  frame.classList.toggle('has-above', toc.scrollTop > 1);
  frame.classList.toggle('has-below', toc.scrollTop + toc.clientHeight < toc.scrollHeight - 1);
};
$('#toc').addEventListener('scroll', updateTocFades);
new ResizeObserver(updateTocFades).observe($('.toc-frame'));
function activateDocTab(group, index, { focus = false } = {}) {
  const tabs = [...group.querySelectorAll(":scope > .doc-tab-list > .doc-tab")];
  const panels = [...group.querySelectorAll(":scope > .doc-tab-panel")];
  if (!tabs.length) return;
  const next = ((index % tabs.length) + tabs.length) % tabs.length;
  tabs.forEach((tab, idx) => {
    const active = idx === next;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  panels.forEach((panel, idx) => {
    const active = idx === next;
    panel.classList.toggle("is-active", active);
    panel.hidden = !active;
  });
  if (focus) tabs[next]?.focus();
  updateReadingSection();
}

$("#article").addEventListener("click", (event) => {
  const tab = event.target.closest(".doc-tab");
  if (!tab) return;
  const group = tab.closest("[data-doc-tabs]");
  if (!group) return;
  activateDocTab(group, Number(tab.dataset.tabIndex) || 0);
});

$("#article").addEventListener("keydown", (event) => {
  const tab = event.target.closest(".doc-tab");
  if (!tab) return;
  const group = tab.closest("[data-doc-tabs]");
  if (!group) return;
  const tabs = [...group.querySelectorAll(":scope > .doc-tab-list > .doc-tab")];
  const currentIndex = tabs.indexOf(tab);
  if (currentIndex < 0) return;
  if (event.key === "ArrowRight") {
    event.preventDefault();
    activateDocTab(group, currentIndex + 1, { focus: true });
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    activateDocTab(group, currentIndex - 1, { focus: true });
  } else if (event.key === "Home") {
    event.preventDefault();
    activateDocTab(group, 0, { focus: true });
  } else if (event.key === "End") {
    event.preventDefault();
    activateDocTab(group, tabs.length - 1, { focus: true });
  }
});

window.addEventListener("hashchange", () => {
  if (site) render();
});
$(".skip-link").onclick = (event) => {
  event.preventDefault();
  $("#content").focus();
  $("#content").scrollIntoView();
};
try {
  const response = await fetch("./site.json");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  site = await response.json();
  initAssistant(site);
  $("#site-title").textContent = site.title;
  render();
} catch (error) {
  $("#article").replaceChildren(
    el("h1", "문서를 불러오지 못했습니다"),
    el("p", `정적 HTTP 서버에서 사이트를 열어주세요. ${error.message}`),
  );
}
