import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const DEFAULT_HISTORY_LIMIT = 20;

export function parseGitLogEntries(stdout) {
  const entries = [];
  const blocks = String(stdout || "")
    .split("\x1e")
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    const [hash, date, author, message] = lines[0].split("\x1f");
    const repoPath = lines[1] || "";
    if (!hash || !date || !repoPath) continue;
    entries.push({
      hash,
      shortHash: hash.slice(0, 7),
      date,
      author: author || "",
      message: message || "",
      repoPath,
    });
  }
  return entries;
}

export async function collectDocumentHistory(
  file,
  { root, repository, limit = DEFAULT_HISTORY_LIMIT, renderHtml },
) {
  if (!file || !root || typeof renderHtml !== "function") return null;
  const maxEntries = Math.max(2, Math.min(50, Number(limit) || DEFAULT_HISTORY_LIMIT));

  try {
    const { stdout: gitPaths } = await execFileAsync(
      "git",
      ["rev-parse", "--git-path", "shallow", "--show-prefix"],
      { cwd: root },
    );
    const [shallowPath, prefix = ""] = gitPaths.split("\n");
    const boundaries = new Set(
      (await readFile(path.resolve(root, shallowPath), "utf8").catch(() => ""))
        .split(/\s+/)
        .filter(Boolean),
    );

    const { stdout: logOutput } = await execFileAsync(
      "git",
      [
        "log",
        `-n`,
        String(maxEntries + 5),
        "--follow",
        "--format=%x1e%H%x1f%aI%x1f%an%x1f%s",
        "--name-only",
        "--",
        file,
      ],
      { cwd: root, maxBuffer: 8 * 1024 * 1024 },
    );

    const rawEntries = parseGitLogEntries(logOutput);
    if (rawEntries.length < 2) return null;

    const snapshots = [];
    let prevNormalized = null;

    for (const entry of rawEntries) {
      if (snapshots.length >= maxEntries) break;
      let source = "";
      try {
        const { stdout } = await execFileAsync(
          "git",
          ["show", `${entry.hash}:${entry.repoPath}`],
          { cwd: root, maxBuffer: 8 * 1024 * 1024 },
        );
        source = stdout;
      } catch {
        continue;
      }
      const normalized = source.replace(/\r\n/g, "\n").trim();
      if (!normalized || normalized === prevNormalized) {
        if (boundaries.has(entry.hash)) break;
        continue;
      }
      prevNormalized = normalized;
      const html = renderHtml(source);
      snapshots.push({
        hash: entry.hash,
        shortHash: entry.shortHash,
        date: entry.date,
        author: entry.author,
        message: entry.message,
        html,
      });
      if (boundaries.has(entry.hash)) break;
    }

    if (snapshots.length < 2) return null;

    const total = snapshots.length;
    const versions = snapshots.map((item, idx) => ({
      ...item,
      version: `v${total - idx}`,
    }));

    let historyUrl = "";
    if (repository) {
      const repo = repository.replace(/\/$/, "").replace(/\.git$/, "");
      const filePath = prefix + path.relative(root, file).split(path.sep).join("/");
      const encodedPath = filePath
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");
      historyUrl = `${repo}/commits/HEAD/${encodedPath}`;
    }

    return {
      versions,
      ...(historyUrl ? { historyUrl } : {}),
    };
  } catch {
    return null;
  }
}
