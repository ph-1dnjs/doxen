const LINK_ICON =
  '<svg class="icon-link" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.1 0l2.1-2.1a5 5 0 0 0-7.1-7.1L11 5"/><path d="M14 11a5 5 0 0 0-7.1 0L4.8 13.1a5 5 0 0 0 7.1 7.1L13 19"/></svg>';
const CHECK_ICON =
  '<svg class="icon-check" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

export function buildHeadingUrl(locationLike, docId, anchor) {
  const origin = locationLike?.origin || "";
  const pathname = locationLike?.pathname || "";
  const hash = `#/${encodeURIComponent(docId)}/${encodeURIComponent(anchor)}`;
  return `${origin}${pathname}${hash}`;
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

export function enhanceHeadingAnchors(articleEl, docId) {
  if (!articleEl || !docId) return 0;
  let count = 0;

  for (const heading of articleEl.querySelectorAll("h2[id], h3[id], h4[id], h5[id], h6[id]")) {
    if (heading.classList.contains("document-version")) continue;
    if (heading.querySelector(":scope > .heading-anchor-btn")) continue;
    const anchor = heading.id;
    if (!anchor) continue;

    heading.classList.add("has-heading-anchor");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "heading-anchor-btn";
    button.setAttribute("aria-label", "섹션 링크 복사");
    button.title = "섹션 링크 복사";
    button.innerHTML = `<span class="copy-icon-stack" aria-hidden="true">${LINK_ICON}${CHECK_ICON}</span>`;

    let resetTimer = 0;
    button.onclick = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(resetTimer);
      const url = buildHeadingUrl(window.location, docId, anchor);
      try {
        window.history.replaceState(null, "", `#/${encodeURIComponent(docId)}/${encodeURIComponent(anchor)}`);
      } catch {
        // Ignore history restrictions in sandboxed origins.
      }
      try {
        await copyText(url);
        button.classList.add("is-copied");
        button.setAttribute("aria-label", "섹션 링크가 복사되었습니다");
        button.title = "복사됨";
      } catch {
        button.classList.remove("is-copied");
        button.setAttribute("aria-label", "섹션 링크 복사에 실패했습니다");
        button.title = "복사 실패";
      }
      resetTimer = window.setTimeout(() => {
        button.classList.remove("is-copied");
        button.setAttribute("aria-label", "섹션 링크 복사");
        button.title = "섹션 링크 복사";
      }, 1600);
    };

    heading.append(button);
    count += 1;
  }

  return count;
}
