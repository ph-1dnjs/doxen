import { access, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { createJiti } from "jiti";
import { readDeploymentState, deploymentFromState } from "./deploy-state.js";

export async function loadConfig(cwd, configPath) {
  let file;
  if (configPath) file = path.resolve(cwd, configPath);
  else {
    for (const name of [
      "docs.config.ts",
      "docs.config.mjs",
      "docs.config.js",
    ]) {
      const candidate = path.join(cwd, name);
      if (
        await access(candidate).then(
          () => true,
          () => false,
        )
      ) {
        file = candidate;
        break;
      }
    }
  }
  if (!file)
    throw new Error("docs.config.ts가 없습니다. docs init을 먼저 실행하세요.");
  const jiti = createJiti(import.meta.url, {
    moduleCache: false,
    fsCache: false,
  });
  const config = await jiti.import(file, { default: true });
  if (!config || typeof config.title !== "string" || !config.title.trim())
    throw new Error("title은 비어 있지 않은 문자열이어야 합니다.");
  if (
    config.description !== undefined &&
    typeof config.description !== "string"
  )
    throw new Error("description은 문자열이어야 합니다.");
  if (!Array.isArray(config.tabs) || !config.tabs.length)
    throw new Error("tabs를 하나 이상 설정하세요.");
  if (
    config.icon !== undefined &&
    typeof config.icon !== "string" &&
    (!config.icon || typeof config.icon !== "object" || Array.isArray(config.icon))
  )
    throw new Error("icon은 HEX 색상 또는 background, color, border를 설정하는 객체여야 합니다.");
  const icon = { background: "#edf8ff", color: "#467792", border: "#bcdff8" };
  const hexColor = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;
  if (config.color !== undefined && (typeof config.color !== "string" || !hexColor.test(config.color)))
    throw new Error("color는 #fff 또는 #ffffff 형식의 HEX 색상이어야 합니다.");
  const color = config.color ?? (typeof config.icon === "string" ? config.icon : undefined);
  const iconColor = config.icon ?? config.color;
  if (typeof iconColor === "string") {
    if (!hexColor.test(iconColor))
      throw new Error("icon은 #fff 또는 #ffffff 형식의 HEX 색상이어야 합니다.");
    const hex = iconColor.slice(1);
    const fullHex = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    const channels = fullHex.match(/../g).map((c) => parseInt(c, 16));
    const mix = (target, amount) =>
      `#${channels.map((c) => Math.round(c + (target - c) * amount).toString(16).padStart(2, "0")).join("")}`;
    icon.background = mix(255, 0.9);
    icon.border = mix(255, 0.6);
    icon.color = mix(0, 0.45);
  } else for (const key of Object.keys(icon)) {
    const value = config.icon?.[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || !hexColor.test(value))
      throw new Error(`icon.${key}는 #fff 또는 #ffffff 형식의 HEX 색상이어야 합니다.`);
    icon[key] = value;
  }
  const root = await realpath(path.dirname(file));
  const slugs = new Set();
  const tabs = [];
  for (const tab of config.tabs) {
    if (
      !tab ||
      typeof tab.title !== "string" ||
      !tab.title.trim() ||
      typeof tab.dir !== "string" ||
      !tab.dir.trim()
    )
      throw new Error("각 탭의 title과 dir을 설정하세요.");
    if (
      typeof tab.slug !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tab.slug) ||
      slugs.has(tab.slug)
    )
      throw new Error(
        "탭 slug는 중복 없는 영문 소문자·숫자·하이픈이어야 합니다.",
      );
    const dir = await realpath(path.resolve(root, tab.dir));
    if (!inside(root, dir) || !(await stat(dir)).isDirectory())
      throw new Error(
        `문서 폴더는 설정 파일 하위의 디렉터리여야 합니다: ${tab.dir}`,
      );
    if (dir === root)
      throw new Error(
        "문서 폴더로 저장소 루트 대신 전용 하위 폴더를 지정하세요.",
      );
    slugs.add(tab.slug);
    tabs.push({ title: tab.title, slug: tab.slug, dir });
  }
  let api;
  if (config.api !== undefined) {
    const value = config.api;
    if (!value || typeof value !== "object" || typeof value.document !== "string" || !value.document.trim())
      throw new Error("api.document에 API 화면으로 사용할 문서 ID를 지정하세요.");
    api = { document: value.document };
    for (const [key, fallback] of [["spec", "api/openapi.json"], ["metadata", "api/spec-metadata.json"]]) {
      const input = value[key] ?? fallback;
      if (typeof input !== "string" || !input.trim()) throw new Error(`api.${key}에 파일 경로를 지정하세요.`);
      const target = path.resolve(root, input);
      const parent = await realpath(path.dirname(target));
      const actual = await realpath(target).catch((error) => { if (error.code !== "ENOENT") throw error; return target; });
      if (!inside(root, parent) || !inside(root, actual)) throw new Error(`api.${key}는 설정 파일 하위 경로여야 합니다.`);
      api[key] = target;
    }
    const rawConsoleUrl = value.consoleUrl ?? value.swaggerUrl;
    if (rawConsoleUrl !== undefined) {
      if (typeof rawConsoleUrl !== "string" || !rawConsoleUrl.trim())
        throw new Error("api.consoleUrl은 비어 있지 않은 URL 문자열이어야 합니다.");
      let parsedUrl;
      try { parsedUrl = new URL(rawConsoleUrl.trim()); } catch {
        throw new Error(`올바른 api.consoleUrl이 아닙니다: ${rawConsoleUrl}`);
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:")
        throw new Error(`api.consoleUrl은 http 또는 https URL이어야 합니다: ${rawConsoleUrl}`);
      api.consoleUrl = parsedUrl.href;
    }
    if (value.consoleLabel !== undefined) {
      if (typeof value.consoleLabel !== "string" || !value.consoleLabel.trim())
        throw new Error("api.consoleLabel은 비어 있지 않은 문자열이어야 합니다.");
      api.consoleLabel = value.consoleLabel.trim();
    }
    if (api.spec === api.metadata) throw new Error("API 명세와 메타데이터 경로는 달라야 합니다.");
  }
  let repository;
  if (config.repository !== undefined) {
    try {
      if (typeof config.repository !== "string") throw new Error();
      const url = new URL(config.repository);
      if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || !/^\/[^/]+\/[^/]+\/?$/.test(url.pathname) || url.search || url.hash) throw new Error();
      repository = url.href;
    } catch { throw new Error("repository에 올바른 GitHub HTTPS 저장소 주소를 지정하세요."); }
  }
  const deploymentState = await readDeploymentState(root, file);
  if (deploymentState && config.deploy !== undefined)
    throw new Error("docs.config의 deploy와 .doxen-deploy.json이 함께 있습니다. 사용할 배포 설정 하나만 유지하세요.");
  return {
    api,
    deploymentState,
    deploy: config.deploy ?? deploymentFromState(deploymentState),
    title: config.title,
    description: config.description || "",
    repository,
    icon,
    color,
    tabs,
    root,
    file,
  };
}

export function inside(root, file) {
  const relative = path.relative(root, file);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}
