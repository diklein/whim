import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

/**
 * What the viewer can see of a tracked project's hook when both run on this machine: the pause flag and the state
 * file the hook writes in <project>/.whim. A deployed viewer sees none of this and `available` is false.
 */
export type LocalProjectState = {
  available: boolean;
  paused: boolean;
  status: "capturing" | "sent" | "queued" | "error" | "idle" | null;
  at: string | null;
  queued: number;
  elements: number | null;
  note: string | null;
  error: string | null;
};

const NONE: LocalProjectState = { available: false, paused: false, status: null, at: null, queued: 0, elements: null, note: null, error: null };

export function localProjectState(dir: string | null | undefined): LocalProjectState {
  if (process.env.VERCEL || !dir || !existsSync(join(dir, "whim.config.json"))) return NONE;
  const whim = join(dir, ".whim");
  let state: Partial<LocalProjectState> & { status?: string } = {};
  try { state = JSON.parse(readFileSync(join(whim, "state.json"), "utf8")); } catch {}
  let queued = 0;
  try { queued = readdirSync(join(whim, "queue")).filter((f) => f.endsWith(".json")).length; } catch {}
  return {
    available: true,
    paused: isPaused(dir),
    status: (["capturing", "sent", "queued", "error", "idle"].includes(state.status ?? "") ? state.status : null) as LocalProjectState["status"],
    at: state.at ?? null,
    queued,
    elements: typeof state.elements === "number" ? state.elements : null,
    note: state.note ?? null,
    error: state.error ?? null,
  };
}

/** `.whim/paused` in the project holding anything but "false" or "0"; mirrors the hook's own check (not the machine-wide flag). */
export function isPaused(dir: string): boolean {
  try {
    const v = readFileSync(join(dir, ".whim", "paused"), "utf8").trim();
    return v !== "false" && v !== "0";
  } catch {
    return false;
  }
}

export function writePaused(dir: string, paused: boolean) {
  mkdirSync(join(dir, ".whim"), { recursive: true });
  writeFileSync(join(dir, ".whim", "paused"), paused ? "true\n" : "false\n");
}

/**
 * The silent baseline after a resume, run with the viewer's own copy of the hook: changes made while paused are not
 * recorded, and the next prompt diffs against now. The same thing /whim resume does from the plugin.
 */
export async function recordBaseline(dir: string): Promise<boolean> {
  const hook = join(process.cwd(), "plugin", "hook", "whim-stop.mjs");
  if (!existsSync(hook)) return false;
  try {
    await promisify(execFile)(process.execPath, [hook, "--baseline"], { cwd: dir, timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
}

/** The shared browser's install state, from ~/.whim/browser/status.json. */
export function browserState(home: string): { status: "ready" | "installing" | "failed" | "missing"; at: string | null; error: string | null } {
  try {
    const s = JSON.parse(readFileSync(join(home, "browser", "status.json"), "utf8"));
    return { status: s.status ?? "missing", at: s.at ?? null, error: s.error ?? null };
  } catch {
    return { status: "missing", at: null, error: null };
  }
}
