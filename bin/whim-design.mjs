#!/usr/bin/env node
// whim-design: Whim's viewer as one command. `start` runs the built app on port 3200 against ~/.whim (PGlite, files
// on disk, labels through your Claude Code login). `status` says whether one is running. No cloning, no build.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const home = process.env.WHIM_HOME || join(homedir(), ".whim");
const port = process.env.PORT || process.env.WHIM_PORT || "3200";
const [verb = "start"] = process.argv.slice(2);

const probe = async () => {
  try {
    const res = await fetch(`http://localhost:${port}/setup`, { signal: AbortSignal.timeout(2_000), redirect: "manual" });
    return res.status < 500;
  } catch {
    return false;
  }
};

if (verb === "status") {
  const up = await probe();
  let seen = null;
  try { seen = JSON.parse(readFileSync(join(home, "viewer.json"), "utf8")); } catch {}
  console.log(up ? `Whim is running at http://localhost:${port}` : `Nothing answers at http://localhost:${port}${seen ? ` (last started ${seen.at} from ${seen.dir})` : ""}`);
  process.exit(up ? 0 : 1);
}

if (verb !== "start") {
  console.log("Usage: whim-design start | status\n\nstart runs the viewer on http://localhost:3200 (PORT to change) with data in ~/.whim (WHIM_HOME to change).");
  process.exit(verb === "help" || verb === "--help" ? 0 : 2);
}

if (await probe()) {
  console.log(`Whim is already running at http://localhost:${port}`);
  process.exit(0);
}
// The built app ships as app.tgz (npm drops node_modules folders from packages) and is unpacked once per version.
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const appDir = join(home, "viewer", version);
const server = join(appDir, "server.js");
if (!existsSync(server)) {
  const archive = join(root, "app.tgz");
  if (!existsSync(archive)) {
    console.error(`The built viewer is missing at ${archive}; reinstall whim-design.`);
    process.exit(1);
  }
  const tmp = `${appDir}.unpacking`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  console.log(`Unpacking Whim ${version} into ${appDir} (one time)...`);
  execFileSync("tar", ["-xzf", archive, "-C", tmp], { stdio: "inherit" });
  renameSync(tmp, appDir);
}
// The plugin reads viewer.json to learn how to bring the viewer back; a packaged viewer is started by name.
const env = { ...process.env, PORT: port, HOSTNAME: process.env.HOSTNAME || "127.0.0.1", WHIM_HOME: home, WHIM_START_COMMAND: "whim-design start", NODE_ENV: "production" };
const child = spawn(process.execPath, [server], { cwd: appDir, env, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
