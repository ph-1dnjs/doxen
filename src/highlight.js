const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

function wrap(kind, text) {
  return `<span class="hl-${kind}">${escapeHtml(text)}</span>`;
}

const LANGUAGE_ALIASES = new Map([
  ["js", "js"],
  ["javascript", "js"],
  ["mjs", "js"],
  ["cjs", "js"],
  ["jsx", "js"],
  ["ts", "ts"],
  ["typescript", "ts"],
  ["mts", "ts"],
  ["cts", "ts"],
  ["tsx", "ts"],
  ["json", "json"],
  ["jsonc", "json"],
  ["sh", "bash"],
  ["bash", "bash"],
  ["zsh", "bash"],
  ["shell", "bash"],
  ["console", "bash"],
  ["html", "html"],
  ["xml", "html"],
  ["svg", "html"],
  ["css", "css"],
  ["scss", "css"],
  ["py", "python"],
  ["python", "python"],
  ["yml", "yaml"],
  ["yaml", "yaml"],
  ["sql", "sql"],
  ["diff", "diff"],
  ["patch", "diff"],
  ["md", "markdown"],
  ["markdown", "markdown"],
  ["go", "clike"],
  ["rust", "clike"],
  ["rs", "clike"],
  ["java", "clike"],
  ["kotlin", "clike"],
  ["kt", "clike"],
  ["swift", "clike"],
  ["c", "clike"],
  ["cpp", "clike"],
  ["csharp", "clike"],
  ["cs", "clike"],
]);

const SKIP_LANGUAGES = new Set(["mermaid", "text", "txt", "plain", "plaintext"]);

export function normalizeLanguage(lang) {
  const raw = String(lang || "")
    .trim()
    .split(/\s+/)[0]
    .toLowerCase();
  if (!raw || SKIP_LANGUAGES.has(raw)) return "";
  return LANGUAGE_ALIASES.get(raw) || "";
}

function tokenizeByRules(code, rules) {
  let out = "";
  let index = 0;
  while (index < code.length) {
    let matched = false;
    for (const rule of rules) {
      rule.pattern.lastIndex = index;
      const result = rule.pattern.exec(code);
      if (!result || result.index !== index) continue;
      if (rule.render) {
        out += rule.render(result);
      } else if (rule.kind) {
        out += wrap(rule.kind, result[0]);
      } else {
        out += escapeHtml(result[0]);
      }
      index += result[0].length;
      matched = true;
      break;
    }
    if (!matched) {
      out += escapeHtml(code[index]);
      index += 1;
    }
  }
  return out;
}

const JS_KEYWORDS =
  /\b(?:as|async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|from|function|get|if|implements|import|in|instanceof|interface|let|new|null|of|package|private|protected|public|readonly|return|satisfies|set|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|with|yield)\b/y;

const CLIKE_KEYWORDS =
  /\b(?:as|async|await|bool|break|case|catch|char|class|const|continue|default|defer|do|double|else|enum|export|extends|extern|false|final|finally|float|fn|for|func|fun|go|if|impl|implements|import|in|int|interface|let|long|loop|match|mod|mut|namespace|new|nil|null|override|package|private|protected|pub|public|return|self|short|signed|sizeof|static|struct|super|switch|template|this|throw|throws|trait|true|try|type|typedef|typename|uint|unsigned|use|using|val|var|virtual|void|volatile|where|while)\b/y;

const PY_KEYWORDS =
  /\b(?:False|None|True|and|as|assert|async|await|break|case|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|match|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b/y;

const SQL_KEYWORDS =
  /\b(?:ADD|ALL|ALTER|AND|AS|ASC|BETWEEN|BY|CASE|CHECK|COLUMN|CONSTRAINT|CREATE|DATABASE|DEFAULT|DELETE|DESC|DISTINCT|DROP|ELSE|END|EXISTS|FOREIGN|FROM|FULL|GROUP|HAVING|IF|IN|INDEX|INNER|INSERT|INTO|IS|JOIN|KEY|LEFT|LIKE|LIMIT|NOT|NULL|OFFSET|ON|OR|ORDER|OUTER|PRIMARY|REFERENCES|REPLACE|RIGHT|SELECT|SET|TABLE|THEN|UNION|UNIQUE|UPDATE|VALUES|VIEW|WHEN|WHERE)\b/iy;

const BASH_KEYWORDS =
  /\b(?:case|do|done|elif|else|esac|export|fi|for|function|if|in|local|readonly|return|select|set|then|unset|until|while)\b/y;

const BASH_COMMANDS =
  /(?:^|(?<=[;&|\n]\s*))(?:npm|npx|yarn|pnpm|node|git|cd|ls|cp|mv|rm|mkdir|cat|echo|curl|grep|sed|awk|chmod|chown|docker|wrangler|doxen|docs)\b/y;

function highlightJs(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /\/\/[^\n]*/y },
    { kind: "com", pattern: /\/\*[\s\S]*?\*\//y },
    { kind: "str", pattern: /`(?:\\[\s\S]|[^`\\])*`/y },
    { kind: "str", pattern: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y },
    { kind: "kw", pattern: JS_KEYWORDS },
    { kind: "num", pattern: /\b(?:0x[\da-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?n?)\b/y },
    {
      pattern: /\b([a-zA-Z_$][\w$]*)(?=\s*\()/y,
      render: (m) => wrap("fn", m[1]),
    },
    { kind: "type", pattern: /\b[A-Z][A-Za-z0-9_]*\b/y },
  ]);
}

function highlightClike(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /\/\/[^\n]*/y },
    { kind: "com", pattern: /\/\*[\s\S]*?\*\//y },
    { kind: "str", pattern: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y },
    { kind: "kw", pattern: CLIKE_KEYWORDS },
    { kind: "num", pattern: /\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?)\b/y },
    {
      pattern: /\b([a-zA-Z_]\w*)(?=\s*\()/y,
      render: (m) => wrap("fn", m[1]),
    },
    { kind: "type", pattern: /\b[A-Z][A-Za-z0-9_]*\b/y },
  ]);
}

function highlightJson(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /\/\/[^\n]*|\/\*[\s\S]*?\*\//y },
    {
      pattern: /("(?:\\.|[^"\\\n])*")(\s*:)/y,
      render: (m) => `${wrap("prop", m[1])}${escapeHtml(m[2])}`,
    },
    { kind: "str", pattern: /"(?:\\.|[^"\\\n])*"/y },
    { kind: "kw", pattern: /\b(?:true|false|null)\b/y },
    { kind: "num", pattern: /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y },
  ]);
}

function highlightBash(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /#[^\n]*/y },
    { kind: "str", pattern: /"(?:\\.|[^"\\])*"|'[^']*'/y },
    { kind: "prop", pattern: /\$(?:\{[^}]+\}|[A-Za-z_]\w*|[0-9?*#@!$-])/y },
    { kind: "kw", pattern: BASH_KEYWORDS },
    { kind: "fn", pattern: BASH_COMMANDS },
    { kind: "attr", pattern: /(?<=\s)--?[A-Za-z0-9][\w-]*/y },
    { kind: "num", pattern: /\b\d+(?:\.\d+)?\b/y },
  ]);
}

function highlightHtml(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /<!--[\s\S]*?-->/y },
    { kind: "kw", pattern: /<!DOCTYPE[^>]*>/iy },
    {
      pattern: /(<\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?>)/y,
      render: (m) => {
        const attrs = tokenizeByRules(m[3], [
          { kind: "str", pattern: /"(?:\\.|[^"])*"|'[^']*'/y },
          { kind: "attr", pattern: /[A-Za-z_:@][\w:.-]*(?=\s*=|\s|$)/y },
        ]);
        return `${escapeHtml(m[1])}${wrap("tag", m[2])}${attrs}${escapeHtml(m[4])}`;
      },
    },
  ]);
}

function highlightCss(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /\/\*[\s\S]*?\*\//y },
    { kind: "str", pattern: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y },
    { kind: "kw", pattern: /@[A-Za-z-]+/y },
    {
      pattern: /(--?[A-Za-z_][\w-]*)(\s*:)/y,
      render: (m) => `${wrap("prop", m[1])}${escapeHtml(m[2])}`,
    },
    { kind: "num", pattern: /#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|dvh|%|ms|s|deg|fr)?\b/y },
    {
      pattern: /\b([a-zA-Z_-][\w-]*)(?=\()/y,
      render: (m) => wrap("fn", m[1]),
    },
    { kind: "tag", pattern: /[.#][A-Za-z_][\w-]*/y },
  ]);
}

function highlightPython(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /#[^\n]*/y },
    { kind: "str", pattern: /(?:[furbFURB]{0,2})(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/y },
    { kind: "attr", pattern: /@[A-Za-z_][\w.]*/y },
    { kind: "kw", pattern: PY_KEYWORDS },
    { kind: "num", pattern: /\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.[\d_]+)?)\b/y },
    {
      pattern: /\b([a-zA-Z_]\w*)(?=\s*\()/y,
      render: (m) => wrap("fn", m[1]),
    },
    { kind: "type", pattern: /\b[A-Z][A-Za-z0-9_]*\b/y },
  ]);
}

function highlightYaml(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /#[^\n]*/y },
    { kind: "str", pattern: /"(?:\\.|[^"\\\n])*"|'[^'\n]*'/y },
    {
      pattern: /(^|\n)([ \t]*(?:-[ \t]+)?)([A-Za-z0-9_.-]+)(?=\s*:)/y,
      render: (m) => `${escapeHtml(m[1])}${escapeHtml(m[2])}${wrap("prop", m[3])}`,
    },
    { kind: "kw", pattern: /\b(?:true|false|null|yes|no|on|off)\b/iy },
    { kind: "num", pattern: /\b\d+(?:\.\d+)?\b/y },
  ]);
}

function highlightSql(code) {
  return tokenizeByRules(code, [
    { kind: "com", pattern: /--[^\n]*|\/\*[\s\S]*?\*\//y },
    { kind: "str", pattern: /'(?:''|[^'])*'/y },
    { kind: "kw", pattern: SQL_KEYWORDS },
    { kind: "num", pattern: /\b\d+(?:\.\d+)?\b/y },
  ]);
}

function highlightDiff(code) {
  return code
    .split("\n")
    .map((line) => {
      if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@"))
        return wrap("attr", line);
      if (line.startsWith("+")) return wrap("add", line);
      if (line.startsWith("-")) return wrap("del", line);
      return escapeHtml(line);
    })
    .join("\n");
}

function highlightMarkdown(code) {
  return code
    .split("\n")
    .map((line) => {
      if (/^#{1,6}\s/.test(line)) return wrap("kw", line);
      if (/^>\s/.test(line)) return wrap("com", line);
      return tokenizeByRules(line, [
        { kind: "str", pattern: /`[^`]+`/y },
        { kind: "fn", pattern: /\*\*[^*]+\*\*/y },
        { kind: "attr", pattern: /\[[^\]]+\]\([^)]+\)/y },
      ]);
    })
    .join("\n");
}

const HIGHLIGHTERS = {
  js: highlightJs,
  ts: highlightJs,
  json: highlightJson,
  bash: highlightBash,
  html: highlightHtml,
  css: highlightCss,
  python: highlightPython,
  yaml: highlightYaml,
  sql: highlightSql,
  diff: highlightDiff,
  markdown: highlightMarkdown,
  clike: highlightClike,
};

export function highlightCode(code, lang) {
  const normalized = normalizeLanguage(lang);
  if (!normalized) return "";
  const fn = HIGHLIGHTERS[normalized];
  if (!fn) return "";
  return fn(String(code || ""));
}
