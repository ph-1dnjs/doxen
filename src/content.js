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
    const tokens = md.parse(doc.source, {});
    const toc = [];
    const figma = [];
    const sections = [{ anchor: "", title: "", text: "" }];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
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
        const anchor = slugger.slug(title) || slugger.slug("section");
        token.attrSet("id", anchor);
        const level = Number(token.tag.slice(1));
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
    doc.title =
      toc.find((heading) => heading.level === 1)?.title ||
      path.basename(doc.path, path.extname(doc.path));
    doc.toc = toc;
    if (figma.length) doc.figma = figma;
    doc.sections = sections
      .filter((section) => section.text.trim())
      .map((section) => ({ ...section, title: section.title || doc.title }));
    doc.html = sanitizeHtml(md.renderer.render(tokens, md.options, {}), {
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
        div: ["class", "id", "data-figma-index"],
        a: ["href", "title", "target", "rel", "aria-label"],
        img: ["src", "alt", "title"],
        input: ["id", "type", "data-section-search", "placeholder"],
        label: ["for"],
        button: [
          "type",
          "data-find-prev",
          "data-find-next",
          "data-figma-select",
          "aria-label",
        ],
        span: ["class", "aria-live", "aria-hidden"],
      },
    });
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
