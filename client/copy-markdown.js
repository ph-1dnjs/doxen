const cache = new Map();

export async function copyMarkdownSource(url, options = {}) {
  if (!url) throw new Error("복사할 Markdown 경로가 없습니다.");
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const writeText =
    options.writeText ||
    (async (text) => {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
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
      if (!ok) throw new Error("클립보드 복사 실패");
    });

  let text = cache.get(url);
  if (typeof text !== "string") {
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`Markdown 불러오기 실패 (${response.status})`);
    text = await response.text();
    cache.set(url, text);
  }
  await writeText(text);
  return text;
}

export function clearMarkdownCache() {
  cache.clear();
}
