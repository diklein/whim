#!/usr/bin/env node
// Installs Playwright and Chromium once into ~/.whim/browser, shared by every tracked project, so no tracked
// project has to carry them. Idempotent and quiet: the SessionStart hook runs it in the background on every
// startup and it exits at once when the browser is already there. `--check` prints the state as JSON.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

export const BROWSER_DIR = join(homedir(), ".whim", "browser");
const STATUS = join(BROWSER_DIR, "status.json");

export function browserStatus() {
  try { return JSON.parse(readFileSync(STATUS, "utf8")); } catch { return null; }
}

export function browserInstalled() {
  try {
    const require = createRequire(join(BROWSER_DIR, "package.json"));
    const { chromium } = require("playwright");
    const exe = chromium.executablePath();
    return Boolean(exe) && existsSync(exe);
  } catch { return false; }
}

const write = (s) => { mkdirSync(BROWSER_DIR, { recursive: true }); writeFileSync(STATUS, JSON.stringify({ ...s, at: new Date().toISOString() })); };

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  if (process.argv.includes("--check")) {
    console.log(JSON.stringify({ ready: browserInstalled(), ...(browserStatus() ?? {}) }));
    process.exit(0);
  }
  if (browserInstalled()) { write({ status: "ready" }); process.exit(0); }
  const s = browserStatus();
  if (s?.status === "installing" && Date.now() - Date.parse(s.at) < 15 * 60_000) process.exit(0); // another run is on it
  write({ status: "installing" });
  try {
    if (!existsSync(join(BROWSER_DIR, "package.json"))) writeFileSync(join(BROWSER_DIR, "package.json"), JSON.stringify({ name: "whim-browser", private: true }));
    execFileSync("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", "playwright@1"], { cwd: BROWSER_DIR, stdio: "ignore", timeout: 10 * 60_000 });
    execFileSync(process.execPath, [join(BROWSER_DIR, "node_modules", "playwright", "cli.js"), "install", "chromium"], { cwd: BROWSER_DIR, stdio: "ignore", timeout: 15 * 60_000 });
    if (browserInstalled()) write({ status: "ready" });
    else { write({ status: "failed", error: "Chromium is missing after install" }); process.exit(1); }
  } catch (e) {
    write({ status: "failed", error: String(e?.message ?? e).slice(0, 300) });
    process.exit(1);
  }
}
