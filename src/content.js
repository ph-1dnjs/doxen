import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import MarkdownIt from "markdown-it";
import container from "markdown-it-container";
import GithubSlugger from "github-slugger";
import sanitizeHtml from "sanitize-html";
import readXlsxFile from "read-excel-file/node";
import { inside } from "./config.js";
import { highlightCode } from "./highlight.js";
import { calloutPlugin } from "./callout.js";
import { extractFigmaSource, parseFigmaUrl } from "./figma.js";
import { collectDocumentHistory } from "./history.js";

const execFileAsync = promisify(execFile);

async function modificationInfo(file, { root, repository }) {
  try {
    const { stdout } = await execFileAsync("git", ["log", "-1", "--format=%H%n%aI%n%an", "--follow", "--", file], { cwd: root });
    const [commit, date, author] = stdout.trim().split("\n");
    if (date) {
      const { stdout: gitPaths } = await execFileAsync("git", ["rev-parse", "--git-path", "shallow", "--show-prefix"], { cwd: root });
      const [shallowPath, prefix] = gitPaths.split("\n");
      const boundaries = await readFile(path.resolve(root, shallowPath), "utf8").catch(() => "");
      if (boundaries.split(/\s+/).includes(commit)) return {};
      if (!repository) return { date, author };
      const filePath = prefix + path.relative(root, file).split(path.sep).join("/");
      const fragment = createHash("sha256").update(filePath).digest("hex");
      const repo = repository.replace(/\/$/, "").replace(/\.git$/, "");
      return { date, author, diffUrl: `${repo}/commit/${commit}#diff-${fragment}` };
    }
  } catch {
    // Files outside Git or environments without Git use the filesystem timestamp.
  }
  return { date: (await stat(file)).mtime.toISOString() };
}

const assetExtensions = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".pdf",
  ".xlsx",
]);
const escape = (text) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const route = (id, anchor = "") =>
  `#/${encodeURIComponent(id)}${anchor ? `/${encodeURIComponent(anchor)}` : ""}`;
const inlineText = (token) =>
  (token.children || [])
    .map((child) =>
      child.type === "softbreak" || child.type === "hardbreak"
        ? " "
        : child.content || "",
    )
    .join("");

const rawHtmlToken = (content) => ({ type: "doc_raw_html", tag: "", nesting: 0, content });

function parseCardItem(itemTokens) {
  const inlines = itemTokens.filter((token) => token.type === "inline");
  if (!inlines.length) return null;
  const firstChildren = inlines[0].children || [];
  const extraDesc = inlines
    .slice(1)
    .map((token) => inlineText(token).trim())
    .filter(Boolean)
    .join(" ");

  const stripSep = (text) => text.trim().replace(/^(?:[—–:]|\s*-\s+|->)\s*/, "").trim();

  const firstIdx = firstChildren.findIndex(
    (child) => !(child.type === "text" && !child.content.trim()),
  );
  if (firstIdx >= 0 && firstChildren[firstIdx].type === "link_open") {
    const href = firstChildren[firstIdx].attrGet("href") || "";
    let closeIdx = firstIdx + 1;
    const titleParts = [];
    while (closeIdx < firstChildren.length && firstChildren[closeIdx].type !== "link_close") {
      titleParts.push(firstChildren[closeIdx].content || "");
      closeIdx++;
    }
    const restParts = firstChildren
      .slice(closeIdx + 1)
      .map((child) => (child.type === "softbreak" || child.type === "hardbreak" ? " " : child.content || ""))
      .join("");
    const title = titleParts.join("").trim() || href;
    const desc = [stripSep(restParts), extraDesc].filter(Boolean).join(" ");
    return { href, title, desc, external: /^https?:\/\//i.test(href) };
  }

  if (firstIdx >= 0 && firstChildren[firstIdx].type === "strong_open") {
    let closeIdx = firstIdx + 1;
    const titleParts = [];
    while (closeIdx < firstChildren.length && firstChildren[closeIdx].type !== "strong_close") {
      titleParts.push(firstChildren[closeIdx].content || "");
      closeIdx++;
    }
    const restParts = firstChildren
      .slice(closeIdx + 1)
      .map((child) => (child.type === "softbreak" || child.type === "hardbreak" ? " " : child.content || ""))
      .join("");
    const title = titleParts.join("").trim();
    const desc = [stripSep(restParts), extraDesc].filter(Boolean).join(" ");
    return { href: "", title, desc, external: false };
  }

  const full = inlineText(inlines[0]).trim();
  const split = full.match(/^(.+?)\s*(?:[—–]|(?:\s+-\s+)|:\s+)\s*(.+)$/);
  if (split) {
    return {
      href: "",
      title: split[1].trim(),
      desc: [split[2].trim(), extraDesc].filter(Boolean).join(" "),
      external: false,
    };
  }
  return { href: "", title: full, desc: extraDesc, external: false };
}

function transformCardContainers(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "container_cards_open") continue;
    let depth = 1;
    let closeIndex = i + 1;
    while (closeIndex < tokens.length && depth > 0) {
      if (tokens[closeIndex].type === "container_cards_open") depth++;
      else if (tokens[closeIndex].type === "container_cards_close") depth--;
      if (depth > 0) closeIndex++;
    }
    const rawCols = Number.parseInt(tokens[i].info.trim().slice(5).trim(), 10);
    const cols = Number.isInteger(rawCols) ? Math.min(4, Math.max(1, rawCols)) : 2;
    const cards = [];
    let itemDepth = 0;
    let itemStart = -1;
    for (let j = i + 1; j < closeIndex; j++) {
      if (tokens[j].type === "list_item_open") {
        if (itemDepth === 0) itemStart = j + 1;
        itemDepth++;
      } else if (tokens[j].type === "list_item_close") {
        itemDepth--;
        if (itemDepth === 0 && itemStart >= 0) {
          const parsed = parseCardItem(tokens.slice(itemStart, j));
          if (parsed && parsed.title) cards.push(parsed);
          itemStart = -1;
        }
      }
    }
    if (!cards.length) continue;
    const html = `<div class="doc-cards" data-cols="${cols}">${cards
      .map((card) => {
        const desc = card.desc ? `<span class="doc-card-desc">${escape(card.desc)}</span>` : "";
        if (card.href) {
          const attrs = card.external ? ' target="_blank" rel="noopener noreferrer"' : "";
          const arrow = card.external ? "↗" : "→";
          return `<a class="doc-card" href="${escape(card.href)}"${attrs}><span class="doc-card-head"><span class="doc-card-title">${escape(card.title)}</span><span class="doc-card-arrow" aria-hidden="true">${arrow}</span></span>${desc}</a>`;
        }
        return `<div class="doc-card is-static"><span class="doc-card-head"><span class="doc-card-title">${escape(card.title)}</span></span>${desc}</div>`;
      })
      .join("")}</div>\n`;
    tokens.splice(i, closeIndex - i + 1, rawHtmlToken(html));
  }
}

function transformTabContainers(tokens) {
  let groupIndex = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "container_tabs_open") continue;
    let depth = 1;
    let closeIndex = i + 1;
    while (closeIndex < tokens.length && depth > 0) {
      if (tokens[closeIndex].type === "container_tabs_open") depth++;
      else if (tokens[closeIndex].type === "container_tabs_close") depth--;
      if (depth > 0) closeIndex++;
    }
    const inner = tokens.slice(i + 1, closeIndex);
    const firstHeading = inner.find((token) => token.type === "heading_open");
    if (!firstHeading) continue;
    const tabLevel = Number(firstHeading.tag.slice(1));
    const panels = [];
    let current = null;
    for (let j = 0; j < inner.length; j++) {
      if (inner[j].type === "heading_open" && Number(inner[j].tag.slice(1)) === tabLevel) {
        const label = inlineText(inner[j + 1]).trim() || `탭 ${panels.length + 1}`;
        current = { label, tokens: [] };
        panels.push(current);
        j += 2; // skip inline + heading_close
        continue;
      }
      if (current) current.tokens.push(inner[j]);
    }
    if (!panels.length) continue;
    const gid = groupIndex++;
    const tabButtons = panels
      .map(
        (panel, idx) =>
          `<button type="button" role="tab" class="doc-tab${idx === 0 ? " is-active" : ""}" id="doc-tab-${gid}-${idx}" aria-controls="doc-panel-${gid}-${idx}" aria-selected="${idx === 0 ? "true" : "false"}" data-tab-index="${idx}">${escape(panel.label)}</button>`,
      )
      .join("");
    const replacement = [
      rawHtmlToken(`<div class="doc-tabs" data-doc-tabs><div class="doc-tab-list" role="tablist">${tabButtons}</div>`),
    ];
    panels.forEach((panel, idx) => {
      replacement.push(
        rawHtmlToken(
          `<div class="doc-tab-panel${idx === 0 ? " is-active" : ""}" role="tabpanel" id="doc-panel-${gid}-${idx}" aria-labelledby="doc-tab-${gid}-${idx}">`,
        ),
        ...panel.tokens,
        rawHtmlToken("</div>"),
      );
    });
    replacement.push(rawHtmlToken("</div>\n"));
    tokens.splice(i, closeIndex - i + 1, ...replacement);
    i += replacement.length - 1;
  }
}

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (
      entry.name.startsWith(".") ||
      entry.name === "node_modules" ||
      entry.isSymbolicLink()
    )
      continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(file)));
    else if (/\.(?:md|xlsx)$/i.test(entry.name)) files.push(file);
  }
  return files.sort((a, b) => a.localeCompare(b, "ko", { numeric: true }));
}

export async function collectSite(config) {
  const documents = [];
  const homeFile = path.join(config.root, "README.md");
  const homeSource = await readFile(homeFile, "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (homeSource !== null && !inside(config.root, await realpath(homeFile)))
    throw new Error("README.md는 설정 파일 하위에 있어야 합니다.");
  const home = homeSource === null ? null : {
    id: "__home", path: "README.md", file: homeFile,
    modified: await modificationInfo(homeFile, config), source: homeSource,
  };
  for (const tab of config.tabs) {
    for (const file of await walk(tab.dir)) {
      const relative = path.relative(tab.dir, file).split(path.sep).join("/");
      documents.push({
        id: `${tab.slug}/${relative.replace(/\.md$/i, "")}`,
        tab: tab.slug,
        path: relative,
        file,
        modified: await modificationInfo(file, config),
        source: await readFile(file, /\.xlsx$/i.test(file) ? undefined : "utf8"),
      });
    }
  }
  const byFile = new Map([...documents, ...(home ? [home] : [])].map((doc) => [doc.file, doc]));
  const assets = new Map();
  for (const doc of [...documents, ...(home ? [home] : [])]) {
    if (/\.xlsx$/i.test(doc.path)) {
      const hash = createHash("sha256").update(doc.source).digest("hex").slice(0, 20);
      const sheets = await readXlsxFile(doc.source, { trim: false });
      assets.set(`${hash}.xlsx`, doc.source);
      assets.set(`${hash}.json`, Buffer.from(JSON.stringify(sheets)));
      doc.title = path.basename(doc.path);
      doc.spreadsheet = { data: `./assets/${hash}.json`, file: `./assets/${hash}.xlsx` };
      doc.toc = [];
      doc.sections = [];
      delete doc.source;
      delete doc.file;
      continue;
    }
    const hash = createHash("sha256").update(doc.source).digest("hex").slice(0, 20);
    assets.set(`${hash}.md`, Buffer.from(doc.source));
    doc.markdown = `./assets/${hash}.md`;
    const slugger = new GithubSlugger();
    const md = new MarkdownIt({
      html: false,
      linkify: true,
      typographer: false,
      highlight: (code, lang) => highlightCode(code, lang),
    });
    md.use(calloutPlugin);
    md.inline.ruler.before("html_inline", "explicit_break", (state, silent) => {
      if (state.src[state.pos] !== "<") return false;
      const match = /^<br[ \t]*\/?>/i.exec(state.src.slice(state.pos, state.posMax));
      if (!match) return false;
      if (!silent) state.push("hardbreak", "br", 0);
      state.pos += match[0].length;
      return true;
    });
    let searchIndex = 0;
    md.use(container, "search", {
      render(tokens, index) {
        if (tokens[index].nesting === -1) return "</div></section>\n";
        const label =
          tokens[index].info.trim().slice(6).trim() || "이 섹션 검색";
        const id = `section-search-${searchIndex++}`;
        return `<section class="search-section"><div class="section-tools"><label for="${id}">${escape(label)}</label><input id="${id}" type="search" data-section-search placeholder="표 안에서 검색"/></div><div class="section-content">`;
      },
    });
    md.use(container, "figma", {
      render(tokens, index) {
        const token = tokens[index];
        if (token.nesting === -1) return "";
        const item = token.meta?.figma;
        if (!item) return "";
        const openLink = item.url
          ? `<a class="figma-ref-link" href="${escape(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escape(item.title)} 원본 Figma 열기">원본 ↗</a>`
          : "";
        return `<div class="figma-ref" data-figma-index="${item.index}"><button type="button" class="figma-ref-select" data-figma-select="${item.index}"><span class="figma-badge">Figma</span><span class="figma-ref-title">${escape(item.title)}</span><span class="figma-ref-action">화면 보기</span></button>${openLink}</div>\n`;
      },
    });
    md.use(container, "cards", {
      render() {
        return "";
      },
    });
    md.use(container, "tabs", {
      render() {
        return "";
      },
    });
    md.renderer.rules.doc_raw_html = (tokenList, idx) => tokenList[idx].content;
    const tokens = md.parse(doc.source, {});
    const toc = [];
    const figma = [];
    const sections = [{ anchor: "", title: "", text: "" }];
    const tabLevelStack = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.type === "container_tabs_open") {
        tabLevelStack.push(null);
        continue;
      }
      if (token.type === "container_tabs_close") {
        tabLevelStack.pop();
        continue;
      }
      if (token.type === "container_figma_open") {
        let depth = 1;
        let closeIndex = i + 1;
        while (closeIndex < tokens.length && depth > 0) {
          if (tokens[closeIndex].type === "container_figma_open") depth++;
          else if (tokens[closeIndex].type === "container_figma_close") depth--;
          if (depth > 0) closeIndex++;
        }
        const infoRest = token.info.trim().slice(5).trim();
        const rawParts = [];
        for (let j = i + 1; j < closeIndex; j++) {
          const inner = tokens[j];
          if (inner.type === "inline" || inner.type === "fence" || inner.type === "code_block") {
            if (inner.content.trim()) rawParts.push(inner.content.trim());
          }
        }
        const rawInner = rawParts.join("\n");
        const inlineUrl = !rawInner && /^https?:\/\//i.test(infoRest);
        const source = extractFigmaSource(inlineUrl ? infoRest : rawInner);
        const parsed = parseFigmaUrl(source.url);
        if (!parsed) {
          throw new Error(
            `올바른 Figma 링크가 아닙니다: ${doc.path} → ${(inlineUrl ? infoRest : rawInner) || "(비어 있음)"}`,
          );
        }
        const infoLabel = inlineUrl ? "" : infoRest;
        const title =
          infoLabel ||
          source.linkLabel ||
          sections.at(-1).title ||
          `Figma 화면 ${figma.length + 1}`;
        const item = {
          index: figma.length,
          id: `figma-${figma.length}`,
          title,
          kind: parsed.kind,
          url: parsed.url,
          embedUrl: parsed.embedUrl,
          ...(parsed.nodeId ? { nodeId: parsed.nodeId } : {}),
          ...(sections.at(-1).anchor ? { anchor: sections.at(-1).anchor } : {}),
        };
        figma.push(item);
        token.meta = { figma: item };
        sections.at(-1).text += `${title}\n`;
        tokens.splice(i + 1, closeIndex - i - 1);
        continue;
      }
      if (token.type === "heading_open") {
        const title = inlineText(tokens[i + 1]);
        const level = Number(token.tag.slice(1));
        if (tabLevelStack.length > 0) {
          if (tabLevelStack[tabLevelStack.length - 1] === null) {
            tabLevelStack[tabLevelStack.length - 1] = level;
          }
          if (level === tabLevelStack[tabLevelStack.length - 1]) {
            continue;
          }
        }
        const anchor = slugger.slug(title) || slugger.slug("section");
        token.attrSet("id", anchor);
        toc.push({ title, anchor, level });
        sections.push({ anchor, title, text: "" });
      }
      if (token.type === "inline")
        sections.at(-1).text += `${inlineText(token)}\n`;
      if (token.type === "fence" || token.type === "code_block")
        sections.at(-1).text += `${token.content}\n`;
      for (const child of token.children || []) {
        if (child.type !== "link_open" && child.type !== "image") continue;
        const attr = child.type === "image" ? "src" : "href";
        const href = child.attrGet(attr);
        if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue;
        if (href.startsWith("#")) {
          child.attrSet(attr, route(doc.id, decodeURIComponent(href.slice(1))));
          continue;
        }
        const [pathname, fragment = ""] = href.split("#");
        const local = path.resolve(
          path.dirname(doc.file),
          decodeURIComponent(pathname.split("?")[0]),
        );
        if (byFile.has(local)) {
          child.attrSet(
            attr,
            route(byFile.get(local).id, decodeURIComponent(fragment)),
          );
          continue;
        }
        if (doc === home && !assetExtensions.has(path.extname(local).toLowerCase())) continue;
        if (/\.md$/i.test(local))
          throw new Error(`깨진 문서 링크: ${doc.path} → ${href}`);
        if (!assetExtensions.has(path.extname(local).toLowerCase()))
          throw new Error(
            `지원하지 않는 로컬 첨부 파일: ${doc.path} → ${href}`,
          );
        const actual = await realpath(local);
        if (!(doc === home ? inside(config.root, actual) : config.tabs.some((tab) => inside(tab.dir, actual))))
          throw new Error(`문서 폴더 밖의 첨부 파일: ${href}`);
        const buffer = await readFile(actual);
        const name = `${createHash("sha256").update(buffer).digest("hex").slice(0, 20)}${path.extname(actual).toLowerCase()}`;
        assets.set(name, buffer);
        child.attrSet(
          attr,
          `./assets/${name}${fragment ? `#${fragment}` : ""}`,
        );
      }
    }
    transformCardContainers(tokens);
    transformTabContainers(tokens);
    doc.title =
      toc.find((heading) => heading.level === 1)?.title ||
      path.basename(doc.path, path.extname(doc.path));
    doc.toc = toc;
    if (figma.length) doc.figma = figma;
    doc.sections = sections
      .filter((section) => section.text.trim())
      .map((section) => ({ ...section, title: section.title || doc.title }));
    const sanitizeDocumentHtml = (rawHtml) =>
      sanitizeHtml(rawHtml, {
        allowedTags: [
          ...sanitizeHtml.defaults.allowedTags,
          "img",
          "input",
          "button",
          "section",
          "aside",
          "mark",
          "label",
        ],
        allowedAttributes: {
          ...sanitizeHtml.defaults.allowedAttributes,
          "*": ["class", "id"],
          aside: ["class", "id", "data-callout"],
          div: [
            "class",
            "id",
            "data-figma-index",
            "data-cols",
            "data-doc-tabs",
            "role",
            "aria-labelledby",
            "hidden",
          ],
          a: ["href", "title", "target", "rel", "aria-label"],
          img: ["src", "alt", "title"],
          input: ["id", "type", "data-section-search", "placeholder"],
          label: ["for"],
          button: [
            "type",
            "role",
            "aria-selected",
            "aria-controls",
            "data-tab-index",
            "data-find-prev",
            "data-find-next",
            "data-figma-select",
            "aria-label",
          ],
          span: ["class", "aria-live", "aria-hidden"],
        },
      });
    doc.html = sanitizeDocumentHtml(md.renderer.render(tokens, md.options, {}));
    const renderHistoryHtml = (rawSource) => {
      const revSlugger = new GithubSlugger();
      const revTokens = md.parse(rawSource, {});
      for (let idx = 0; idx < revTokens.length; idx++) {
        if (revTokens[idx].type !== "heading_open") continue;
        const headingTitle = inlineText(revTokens[idx + 1]);
        const headingAnchor = revSlugger.slug(headingTitle) || revSlugger.slug("section");
        revTokens[idx].attrSet("id", headingAnchor);
      }
      transformCardContainers(revTokens);
      transformTabContainers(revTokens);
      return sanitizeDocumentHtml(md.renderer.render(revTokens, md.options, {}));
    };
    const history = await collectDocumentHistory(doc.file, {
      root: config.root,
      repository: config.repository,
      renderHtml: renderHistoryHtml,
    });
    if (history) {
      const historyPayload = Buffer.from(JSON.stringify(history));
      const historyHash = createHash("sha256")
        .update(historyPayload)
        .digest("hex")
        .slice(0, 20);
      assets.set(`${historyHash}.history.json`, historyPayload);
      doc.history = {
        url: `./assets/${historyHash}.history.json`,
        count: history.versions.length,
        latestVersion: history.versions[0].version,
        ...(history.historyUrl ? { historyUrl: history.historyUrl } : {}),
      };
    }
    delete doc.source;
    delete doc.file;
  }
  return {
    data: {
      title: config.title,
      description: config.description,
      ...(config.repository ? { repository: config.repository } : {}),
      tabs: config.tabs.map(({ title, slug }) => ({ title, slug })),
      ...(home ? { home } : {}),
      documents,
    },
    assets,
  };
}
