const LANGUAGE_LABELS = {
  js: "JavaScript",
  javascript: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  json: "JSON",
  jsonc: "JSONC",
  sh: "Shell",
  shell: "Shell",
  bash: "Bash",
  zsh: "Zsh",
  html: "HTML",
  xml: "XML",
  svg: "SVG",
  css: "CSS",
  scss: "SCSS",
  py: "Python",
  python: "Python",
  yml: "YAML",
  yaml: "YAML",
  sql: "SQL",
  md: "Markdown",
  markdown: "Markdown",
  diff: "Diff",
  go: "Go",
  rs: "Rust",
  rust: "Rust",
  java: "Java",
  kt: "Kotlin",
  kotlin: "Kotlin",
  swift: "Swift",
  c: "C",
  cpp: "C++",
  cs: "C#",
  csharp: "C#",
  dockerfile: "Dockerfile",
  toml: "TOML",
  http: "HTTP",
};

const COPY_ICON =
  '<svg class="icon-copy" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const CHECK_ICON =
  '<svg class="icon-check" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

export function extractCodeLanguage(className) {
  const match = /\blanguage-([a-z0-9_+-]+)\b/i.exec(String(className || ""));
  if (!match) return "";
  const raw = match[1].toLowerCase();
  if (raw === "mermaid" || raw === "text" || raw === "txt" || raw === "plain" || raw === "plaintext")
    return "";
  return LANGUAGE_LABELS[raw] || raw.toUpperCase();
}

export function isDiagramCodeBlock(codeEl) {
  if (!codeEl) return false;
  const className = codeEl.className || "";
  if (/\blanguage-mermaid\b/i.test(className)) return true;
  if (!className && /^\s*sequenceDiagram\b/.test(codeEl.textContent || "")) return true;
  return false;
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.append(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  return ok;
}

export function enhanceCodeBlocks(articleEl) {
  if (!articleEl) return 0;
  let count = 0;

  for (const pre of [...articleEl.querySelectorAll("pre")]) {
    if (pre.closest(".code-block")) continue;
    const code = pre.querySelector(":scope > code");
    if (!code || isDiagramCodeBlock(code)) continue;

    const lang = extractCodeLanguage(code.className);
    const wrapper = document.createElement("div");
    wrapper.className = "code-block";
    if (lang) wrapper.classList.add("has-lang");

    const toolbar = document.createElement("div");
    toolbar.className = "code-block-toolbar";

    if (lang) {
      const badge = document.createElement("span");
      badge.className = "code-block-lang";
      badge.textContent = lang;
      toolbar.append(badge);
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy-btn";
    button.setAttribute("aria-label", "코드 복사");
    button.title = "코드 복사";
    button.innerHTML = `<span class="copy-icon-stack" aria-hidden="true">${COPY_ICON}${CHECK_ICON}</span>`;

    let resetTimer = 0;
    button.onclick = async () => {
      clearTimeout(resetTimer);
      try {
        await copyText(code.textContent || "");
        button.classList.add("is-copied");
        button.setAttribute("aria-label", "코드가 복사되었습니다");
        button.title = "복사됨";
      } catch {
        button.classList.remove("is-copied");
        button.setAttribute("aria-label", "코드 복사에 실패했습니다");
        button.title = "복사 실패";
      }
      resetTimer = window.setTimeout(() => {
        button.classList.remove("is-copied");
        button.setAttribute("aria-label", "코드 복사");
        button.title = "코드 복사";
      }, 1600);
    };

    toolbar.append(button);
    pre.before(wrapper);
    wrapper.append(toolbar, pre);
    count += 1;
  }

  return count;
}
