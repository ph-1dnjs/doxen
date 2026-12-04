const CALLOUT_LABELS = {
  note: "참고",
  tip: "팁",
  important: "중요",
  warning: "주의",
  caution: "위험",
};

const CALLOUT_MARKER = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\n]+))?$/i;

function escapeHtml(text) {
  return String(text).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}

export function parseCalloutMarker(line) {
  const match = CALLOUT_MARKER.exec(String(line || "").trim());
  if (!match) return null;
  const type = match[1].toLowerCase();
  const customTitle = match[2]?.trim() || "";
  return {
    type,
    title: customTitle || CALLOUT_LABELS[type],
  };
}

export function calloutPlugin(md) {
  md.core.ruler.after("block", "doxen_callout", (state) => {
    const tokens = state.tokens;

    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== "blockquote_open") continue;

      let depth = 1;
      let closeIndex = -1;
      for (let j = i + 1; j < tokens.length; j++) {
        if (tokens[j].type === "blockquote_open") depth += 1;
        else if (tokens[j].type === "blockquote_close") {
          depth -= 1;
          if (depth === 0) {
            closeIndex = j;
            break;
          }
        }
      }
      if (closeIndex === -1) continue;

      if (
        tokens[i + 1]?.type !== "paragraph_open" ||
        tokens[i + 2]?.type !== "inline" ||
        tokens[i + 3]?.type !== "paragraph_close"
      ) {
        continue;
      }

      const inline = tokens[i + 2];
      const firstLine = inline.content.split("\n")[0];
      const parsed = parseCalloutMarker(firstLine);
      if (!parsed) continue;

      const openToken = new state.Token("callout_open", "aside", 1);
      openToken.meta = parsed;
      openToken.block = true;
      openToken.map = tokens[i].map;

      const closeToken = new state.Token("callout_close", "aside", -1);
      closeToken.block = true;

      tokens[i] = openToken;
      tokens[closeIndex] = closeToken;

      const remainingLines = inline.content.split("\n").slice(1).join("\n");
      if (!remainingLines.trim()) {
        // Marker occupied the entire first paragraph; remove that paragraph.
        tokens.splice(i + 1, 3);
      } else {
        inline.content = remainingLines;
      }
    }
  });

  md.renderer.rules.callout_open = (tokens, idx) => {
    const { type, title } = tokens[idx].meta;
    return `<aside class="callout callout-${type}" data-callout="${type}"><span class="callout-icon" aria-hidden="true"></span><div class="callout-content"><p class="callout-title">${escapeHtml(title)}</p><div class="callout-body">\n`;
  };

  md.renderer.rules.callout_close = () => "</div></div></aside>\n";
}
