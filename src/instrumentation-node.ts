import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * On boot, a local viewer records where it lives in ~/.whim/viewer.json so the Claude Code plugin can probe it,
 * tell the user whether it is running, and start it from that directory when it is not. Deployed, nothing is written.
 */
if (!process.env.VERCEL) {
  try {
    const dir = process.env.WHIM_HOME || join(homedir(), ".whim");
    mkdirSync(dir, { recursive: true });
    const port = process.env.PORT ?? process.env.WHIM_PORT ?? "3200";
    // A packaged viewer (whim-design) names the command that starts it; a checkout is started with its dev script.
    const command = process.env.WHIM_START_COMMAND;
    writeFileSync(join(dir, "viewer.json"), JSON.stringify({ dir: process.cwd(), url: `http://localhost:${port}`, pid: process.pid, at: new Date().toISOString(), ...(command ? { command } : {}) }));
  } catch {
    // Never let bookkeeping stop the viewer.
  }
}
