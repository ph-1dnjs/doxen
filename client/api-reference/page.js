import { mountApiReference } from "./viewer.js";

export function renderApiReference(doc, anchor, tabTitle = "API") {
  if (!doc.apiReference) return false;
  const host = document.createElement("div");
  host.className = "api-reference-view";
  host.dataset.theme = document.documentElement.dataset.theme || "light";
  const root = host.attachShadow({ mode: "open" });
  document.querySelector("#article").replaceChildren(host);
  mountApiReference(root, anchor, doc.id, tabTitle);
  window.scrollTo(0, 0);
  return true;
}
