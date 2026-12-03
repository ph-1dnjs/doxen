const allowedHosts = new Set(["www.figma.com", "figma.com", "embed.figma.com"]);
const pathPattern =
  /^\/(design|file|proto|board|slides|deck|make)\/([a-zA-Z0-9_-]+)(?:\/.*)?$/;

export function extractFigmaSource(raw) {
  const text = String(raw || "").trim();
  if (!text) return { url: "", linkLabel: "" };

  const markdownLink = /\[([^\]]*)\]\((https:\/\/[^\s)]+)\)/i.exec(text);
  if (markdownLink) {
    return {
      url: markdownLink[2].trim(),
      linkLabel: markdownLink[1].trim(),
    };
  }

  const iframeSrc = /<iframe\b[^>]*\bsrc=["'](https:\/\/[^"']+)["']/i.exec(
    text,
  );
  if (iframeSrc) {
    return { url: iframeSrc[1].trim(), linkLabel: "" };
  }

  const bareUrl = /<?(https:\/\/[^\s<>)"']+)>?/i.exec(text);
  if (bareUrl) {
    return { url: bareUrl[1].trim(), linkLabel: "" };
  }

  return { url: text.split(/\r?\n/, 1)[0].trim(), linkLabel: "" };
}

export function parseFigmaUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!allowedHosts.has(hostname)) {
    return null;
  }
  const match = pathPattern.exec(parsed.pathname);
  if (!match) {
    return null;
  }

  const rawKind = match[1];
  const kind = rawKind === "file" ? "design" : rawKind;

  const embed = new URL(parsed.toString());
  embed.hostname = "embed.figma.com";
  if (rawKind === "file") {
    embed.pathname = embed.pathname.replace(/^\/file\//, "/design/");
  }
  embed.searchParams.set("embed-host", "doxen");

  const open = new URL(parsed.toString());
  open.hostname = "www.figma.com";
  open.searchParams.delete("embed-host");

  const nodeId = parsed.searchParams.get("node-id") || undefined;

  return {
    kind,
    url: open.toString(),
    embedUrl: embed.toString(),
    ...(nodeId ? { nodeId } : {}),
  };
}
