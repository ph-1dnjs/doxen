import {
  mkdir,
  readFile,
  writeFile,
  readdir,
  lstat,
  rename,
  rm,
  mkdtemp,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { extendSiteFiles } from "./api.js";
import { collectSite } from "./content.js";
import { inside } from "./config.js";
import { build as bundle } from "esbuild";
import { chunksForSite, identifyChunks, indexVersion } from "../client/rag.js";
import { buildVectorIndex, createVectorEmbedder } from "./vector-index.js";

const client = fileURLToPath(new URL("../client/", import.meta.url));
const marker = ".doxen-output";
let presentationAssets;

function getPresentationAssets() {
  return presentationAssets ||= bundle({
    entryPoints: {
      diagrams: path.join(client, "diagrams.js"),
      fonts: path.join(client, "fonts.css"),
      "rag-worker": path.join(client, "rag-worker.js"),
    },
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    outdir: path.join(client, "generated"),
    assetNames: "fonts/[name]-[hash]",
    chunkNames: "chunks/[name]-[hash]",
    loader: { ".woff2": "file" },
    write: false,
  }).catch((error) => {
    presentationAssets = undefined;
    throw error;
  });
}

export async function siteFiles(config, dev = false, options = {}) {
  const { data, assets } = await collectSite(config);
  if (!dev && config.deploy?.workersAiFree === true) data.assistant = { provider: "workers-ai-free" };
  const files = new Map();
  const initial = new Intl.Segmenter("ko", { granularity: "grapheme" })
    .segment(config.title.trim().normalize("NFC"))[Symbol.iterator]()
    .next().value.segment.replace(/[a-z]/g, (c) => c.toUpperCase());
  files.set(
    "/favicon.svg",
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="${config.icon.background}"/><text x="16" y="16" dominant-baseline="middle" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="${config.icon.color}">${initial.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</text></svg>`,
    ),
  );
  for (const name of ["index.html", "app.js", "style.css", "search.js", "comments.js", "assistant.js", "theme.js", "figma.js", "toc-indicator.js", "code-block.js", "heading-anchor.js", "image-lightbox.js", "copy-markdown.js", "back-to-top.js", "doc-diff.js"])
    files.set(`/${name}`, await readFile(path.join(client, name)));
  for (const output of (await getPresentationAssets()).outputFiles) {
    const name = path.relative(path.join(client, "generated"), output.path).split(path.sep).join("/");
    files.set(`/${name}`, Buffer.from(output.contents));
  }
  const ort = path.dirname(createRequire(import.meta.url).resolve("onnxruntime-web"));
  for (const name of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"])
    files.set(`/${name}`, await readFile(path.join(ort, name)));
  for (const name of ["page.js", "viewer.js", "model.js", "viewer.css"])
    files.set(`/api-reference/${name}`, await readFile(path.join(client, "api-reference", name)));
  let html = files.get("/index.html").toString();
  html = html.replace(
    '<span class="brand-icon">D</span',
    `<span class="brand-icon">${initial.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</span`,
  );
  const theme = config.color
    ? `;--accent:${config.color};--accent-soft:color-mix(in srgb, ${config.color} 8%, white);--accent-border:color-mix(in srgb, ${config.color} 40%, white);--accent-highlight:color-mix(in srgb, ${config.color} 25%, white)`
    : "";
  const darkTheme = config.color
    ? `;--accent-soft:color-mix(in srgb, ${config.color} 16%, #181b21);--accent-border:color-mix(in srgb, ${config.color} 45%, #2a303a);--accent-highlight:color-mix(in srgb, ${config.color} 32%, #181b21)`
    : "";
  const darkIcon = `--icon-background:color-mix(in srgb, ${config.icon.background} 22%, #181b21);--icon-color:color-mix(in srgb, ${config.icon.color} 45%, #f3f5f7);--icon-border:color-mix(in srgb, ${config.icon.border} 42%, #2a303a)`;
  html = html.replace(
    "</head>",
    `<style>:root{--icon-background:${config.icon.background};--icon-color:${config.icon.color};--icon-border:${config.icon.border}${theme}}:root[data-theme="dark"]{${darkIcon}${darkTheme}}</style></head>`,
  );
  html = html.replace(
    "<title>Doxen</title>",
    `<title>${config.title.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</title>`,
  );
  if (config.description)
    html = html.replace(
      "</head>",
      `<meta name="description" content="${config.description.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}"/></head>`,
    );
  if (dev)
    html = html.replace(
      "</body>",
      '<script>new EventSource("/__events").addEventListener("reload",()=>location.reload())</script></body>',
    );
  files.set("/index.html", Buffer.from(html));
  files.set("/site.json", Buffer.from(JSON.stringify(data)));
  for (const [name, buffer] of assets) files.set(`/assets/${name}`, buffer);
  await extendSiteFiles(files, config);
  if (!dev && config.deploy?.workersAiFree === true) {
    const chunks = await identifyChunks(chunksForSite(JSON.parse(files.get("/site.json").toString())));
    for (const chunk of chunks) files.set(`/__doxen-chunks/${chunk.id}.json`, Buffer.from(JSON.stringify(chunk)));
    const version = await indexVersion(chunks);
    files.set("/__doxen-chunks/version.json", Buffer.from(JSON.stringify({ version, chunks: chunks.length })));
    const vectors = await buildVectorIndex(chunks, version, config.root, options.createEmbedder || createVectorEmbedder);
    files.set("/__doxen-chunks/vectors.json", Buffer.from(JSON.stringify(vectors.manifest)));
    files.set("/__doxen-chunks/vectors.bin", vectors.bytes);
  }
  return files;
}

export async function build(config, options = {}) {
  if (config.deploymentState && !config.deploymentState.ready)
    throw new Error("비공개 배포 설정이 아직 완료되지 않았습니다. npx doxen deploy를 다시 실행하세요.");
  const out = path.join(config.root, ".docs-dist");
  if (config.tabs.some((tab) => inside(tab.dir, out) || inside(out, tab.dir)))
    throw new Error(".docs-dist를 문서 폴더로 사용하거나 포함할 수 없습니다.");
  const info = await lstat(out).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (info && (!info.isDirectory() || info.isSymbolicLink()))
    throw new Error(".docs-dist는 일반 디렉터리여야 합니다.");
  if (
    info &&
    (await readdir(out)).length &&
    !(await readFile(path.join(out, marker), "utf8").then(
      (value) => value === "doxen\n",
      () => false,
    ))
  )
    throw new Error(
      "기존 .docs-dist가 Doxen 빌드 폴더가 아니므로 덮어쓰지 않습니다.",
    );
  const files = await siteFiles(config, false, options);
  if (config.deploy !== undefined) {
    const { protectedFiles } = await import("./deploy.js");
    for (const [name, buffer] of await protectedFiles(config.deploy)) files.set(name, buffer);
  }
  const temporary = await mkdtemp(path.join(config.root, ".docs-build-"));
  try {
    for (const [name, buffer] of files) {
      const target = path.join(temporary, name.slice(1));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, buffer);
    }
    await writeFile(path.join(temporary, marker), "doxen\n");
    await rm(out, { recursive: true, force: true });
    await rename(temporary, out);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  return out;
}
