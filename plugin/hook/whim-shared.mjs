// Shared by the two hooks: config, pause flags, and the state file the status line reads.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export function readJson(p) {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; }
}

/** `.whim/paused` in the project or `~/.whim/paused`, holding anything but "false" or "0". */
export function isPaused(cwd) {
  for (const p of [join(cwd, ".whim", "paused"), join(homedir(), ".whim", "paused")]) {
    if (!existsSync(p)) continue;
    const v = readFileSync(p, "utf8").trim();
    if (v !== "false" && v !== "0") return true;
  }
  return false;
}

/** What the hook is doing, for the plugin's status line: capturing, sent, queued, idle. */
export function writeState(cwd, state) {
  try {
    const dir = join(cwd, ".whim");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "state.json"), JSON.stringify({ ...state, at: new Date().toISOString() }));
  } catch {}
}

export function isLocalEndpoint(endpoint) {
  try {
    const h = new URL(endpoint).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
  } catch { return false; }
}

/** The project this hook runs in, as Whim files it: a stable slug, a display name, and where it lives. */
export function projectInfo(cwd) {
  const pkg = readJson(join(cwd, "package.json"));
  const raw = String(pkg?.name || basename(cwd)).replace(/^@[^/]+\//, "");
  const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "project";
  const name = raw.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim() || "Project";
  return { slug, name, dir: cwd };
}
