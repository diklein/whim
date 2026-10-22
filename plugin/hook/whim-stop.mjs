#!/usr/bin/env node
// Stop hook: snapshot the project to a hidden ref, diff against the last snapshot,
// and post the prompt plus changed files to Whim. Deliberately simple.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureElements, contactSheets } from "./whim-capture.mjs";
import { resolveDynamic, routesFromPaths } from "./whim-routes.mjs";
import { ALWAYS_IGNORED, globToRe, ignoredGlobs, isIgnored, redact } from "./whim-secrets.mjs";
import { isLocalEndpoint, isPaused, projectInfo, readJson, writeState } from "./whim-shared.mjs";

const REF = "refs/whim/snapshots";
const IMAGE = /\.(png|jpe?g|webp|gif|svg)$/i;
const MAX_TEXT = 200_000;
const MAX_IMAGE = 2_000_000;
const MAX_DIFF = 300_000;
// Whim runs on Vercel, where a request body over 4.5 MB is refused before the route sees it. Keep the JSON under this.
const MAX_PAYLOAD = 3_800_000;
const MAX_RESPONSE = 4_000;

// `--baseline` (from /whim resume): snapshot the tree without recording a turn, so the next capture
// diffs against now rather than against the last snapshot before the pause. Stdin is not read then,
// since an open stdin listener would keep the process alive after the snapshot.
const BASELINE = process.argv.includes("--baseline");
// `--dry-run` (from /whim dry-run): print what the next capture would send, redactions and all, and send nothing.
const DRY_RUN = process.argv.includes("--dry-run");
if (BASELINE) {
  run({ cwd: process.cwd() }).then(() => process.exit(0), () => process.exit(1));
} else if (DRY_RUN) {
  dryRun(process.cwd()).then((text) => { process.stdout.write(text + "\n"); process.exit(0); }, (e) => { process.stdout.write(`Dry run failed: ${e?.message ?? e}\n`); process.exit(1); });
} else {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (raw += c));
  process.stdin.on("end", () => {
    const input = JSON.parse(raw || "{}");
    run(input).catch((e) => {
      const cwd = input.cwd || process.cwd();
      try { writeFileSync(join(cwd, ".whim", "last-error.log"), `${new Date().toISOString()} ${e?.stack || e}\n`, { flag: "a" }); } catch {}
      writeState(cwd, { status: "error", error: String(e?.message ?? e).slice(0, 200) });
      process.exit(0);
    });
  });
}

async function run(input) {
  const cwd = input.cwd || process.cwd();
  const whimDir = join(cwd, ".whim");
  mkdirSync(join(whimDir, "queue"), { recursive: true });
  const config = readJson(join(cwd, "whim.config.json"));
  if (!config?.endpoint) return;
  if (!BASELINE && isPaused(cwd)) { note(whimDir, "skipped: paused"); return; }

  // Earlier captures that failed to upload go first, on every run: a turn that changed nothing, a baseline, or a Stop
  // with no prompt still drains the queue, so a capture never waits for the next change to land.
  const token = resolveToken(cwd, config.tokenEnv || "WHIM_TOKEN") ?? (isLocalEndpoint(config.endpoint) ? "" : null);
  if (token !== null) await drainQueue(cwd, whimDir, config, token);

  const pending = readJson(join(whimDir, "pending.json"));
  const prompts = (pending?.prompts ?? (pending?.prompt ? [pending.prompt] : [])).map((p) => String(p).trim()).filter(Boolean);
  const prompt = BASELINE ? "baseline after resume" : redact(prompts.join("\n\n")).text;
  if (!prompt) { writeState(cwd, { status: queueDepth(whimDir) ? "queued" : "idle", queued: queueDepth(whimDir) }); return; }
  // The agent's final message of the turn, trimmed: the summary when the viewer has no model to write one.
  const response = BASELINE ? null : redact(String(input.last_assistant_message ?? "").trim().slice(0, MAX_RESPONSE)).text || null;
  rmSync(join(whimDir, "pending.json"), { force: true });
  if (!BASELINE) writeState(cwd, { status: "capturing" });

  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
  const env = { ...process.env, GIT_INDEX_FILE: join(whimDir, "index") };
  const gitIdx = (...args) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();

  // Snapshot the whole working tree with a temporary index; the user's branch is untouched.
  let parent = "";
  try { parent = git("rev-parse", "-q", "--verify", REF); } catch {}
  gitIdx("add", "-A");
  try { gitIdx("rm", "-r", "--cached", "--quiet", "--ignore-unmatch", ".whim"); } catch {}
  const tree = gitIdx("write-tree");
  // Nothing on disk changed since the last snapshot: nothing to record. This is what a second Stop in the
  // same turn looks like, and it used to post a duplicate prompt with an empty diff.
  if (parent) {
    let parentTree = "";
    try { parentTree = git("rev-parse", `${parent}^{tree}`); } catch {}
    if (parentTree === tree) { note(whimDir, "skipped: no changes since the last snapshot"); writeState(cwd, { status: "idle" }); return; }
  }
  const args = ["commit-tree", tree, "-m", `whim: ${prompt.split("\n")[0].slice(0, 120)}`];
  if (parent) args.push("-p", parent);
  const commit = git(...args);
  git("update-ref", REF, commit);
  if (BASELINE) { note(whimDir, "baseline snapshot recorded"); writeState(cwd, { status: "idle" }); return; }

  // What changed since the last snapshot.
  const { changedFiles, diff, redactions, ignored } = parent ? collectChanges(cwd, git, config, parent, commit) : { changedFiles: [], diff: "", redactions: 0, ignored: [] };

  // Element screenshots and DOM snapshots from the running app, one page or several. Never blocks the turn if it fails.
  // `urls` (or a single `url`) lists the pages to open; an element seen on an earlier page is not captured again,
  // but every page it appears on is recorded in `pages` so Whim can say where a subject lives.
  // The pages the diff touched are screenshotted too (app/controls/page.tsx means /controls), on the first configured
  // URL's origin; a dynamic route with no concrete URL configured is reported on the turn rather than skipped quietly.
  let capture = null;
  const configuredUrls = [].concat(config.urls ?? config.url ?? []).filter(Boolean);
  const derived = routesFromPaths(changedFiles.map((f) => f.path), configuredUrls);
  const urls = [...new Set([...configuredUrls, ...derived.urls])];
  if (urls.length && changedFiles.length) {
    capture = { elements: [], patterns: [], css: null, fonts: [], roots: null, error: null };
    const seenSlugs = new Map();
    const seenFonts = new Set();
    const patternsBySlug = new Map();
    const errors = [];
    const links = [];
    const queue = [...urls];
    let dynamicPending = derived.dynamic.length > 0;
    for (let i = 0; i < queue.length; i++) {
      const url = queue[i];
      try {
        const page = await captureElements(cwd, url);
        if (page.skipped) { capture.error = page.skipped; break; }
        if (page.warning) errors.push(page.warning);
        links.push(...(page.links ?? []));
        // A dynamic page that changed is screenshotted at the first link to it seen so far; after the configured
        // pages, whatever still has no link keeps its note.
        if (dynamicPending && i === queue.length - 1) {
          const resolved = resolveDynamic(derived.dynamic, links);
          for (const u of resolved.urls) if (!queue.includes(u)) queue.push(u);
          errors.push(...resolved.notes);
          dynamicPending = false;
        }
        for (const el of page.elements) {
          const seen = seenSlugs.get(el.slug);
          if (seen) seen.pages.push(url);
          else { seenSlugs.set(el.slug, el); el.pages = [url]; capture.elements.push(el); }
        }
        // Patterns merge across pages: one button family per turn, distinct renders in page order, counts summed.
        for (const p of page.patterns ?? []) {
          const merged = patternsBySlug.get(p.slug) ?? { slug: p.slug, instances: [], pages: [], count: 0 };
          if (!merged.pages.includes(url)) merged.pages.push(url);
          for (const inst of p.instances) {
            merged.count += inst.count;
            const same = merged.instances.find((x) => x.hash === inst.hash);
            if (same) same.count += inst.count;
            else merged.instances.push(inst);
          }
          patternsBySlug.set(p.slug, merged);
        }
        for (const f of page.fonts) if (!seenFonts.has(f.hash)) { seenFonts.add(f.hash); capture.fonts.push(f); }
        capture.css ??= page.css;
        capture.roots ??= page.roots;
      } catch (e) {
        errors.push(`${url} unreachable: ${e?.message ?? e}`);
      }
    }
    if (patternsBySlug.size) {
      const list = [...patternsBySlug.values()];
      let sheets = new Map();
      try { sheets = await contactSheets(cwd, list); } catch {}
      capture.patterns = list.map((p) => ({ ...p, sheet: sheets.get(p.slug) ?? null }));
    }
    if (errors.length) capture.error = errors.join("; ");
  } else if (derived.notes.length) {
    capture = { elements: [], patterns: [], css: null, fonts: [], roots: null, error: derived.notes.join("; ") };
  }

  const payload = {
    project: projectInfo(cwd),
    prompt,
    response,
    snapshotSha: commit,
    diff: diff.slice(0, MAX_DIFF),
    changedFiles: changedFiles.filter(Boolean).slice(0, 200),
    capturedAt: new Date().toISOString(),
    elements: capture?.elements ?? [],
    patterns: capture?.patterns ?? [],
    pageCss: capture?.css ?? null,
    fonts: capture?.fonts ?? [],
    roots: capture?.roots ?? null,
    // Whim accepts up to 500 characters here; a Playwright launch error alone can be longer, and a rejected upload would lose the turn.
    captureError: trimError([capture?.error ?? capture?.skipped, redactions ? `${redactions} secret-like string${redactions === 1 ? "" : "s"} redacted` : null, ignored.length ? `${ignored.length} ignored file${ignored.length === 1 ? "" : "s"} left out` : null].filter(Boolean).join("; ")),
  };

  // A viewer on localhost needs no token; a deployed one does.
  if (token === null) { logError(whimDir, "no token: set " + (config.tokenEnv || "WHIM_TOKEN")); queue(whimDir, payload); writeState(cwd, { status: "queued", queued: queueDepth(whimDir) }); return; }
  payload.queued = queueDepth(whimDir);
  shrink(payload, MAX_PAYLOAD);
  if (await send(config.endpoint, token, payload, whimDir)) writeState(cwd, { status: "sent", queued: queueDepth(whimDir), elements: payload.elements.length, note: payload.captureError });
  else { queue(whimDir, payload); writeState(cwd, { status: "queued", queued: queueDepth(whimDir) }); }
}

/**
 * The files and the unified diff between two snapshots, with ignored paths left out and credential-shaped strings
 * replaced. Ignored paths: the built-in list (env files, keys, certificates) plus the project's .whimignore.
 */
function collectChanges(cwd, git, config, parent, commit) {
  const ignoredGlobsList = ignoredGlobs(cwd);
  const changedFiles = [];
  const ignored = [];
  let redactions = 0;
  const status = git("diff-tree", "-r", "--name-status", "--no-renames", parent, commit);
  for (const line of status.split("\n").filter(Boolean)) {
    const [code, ...rest] = line.split("\t");
    const path = rest.join("\t");
    if (!matches(path, config.include)) continue;
    if (isIgnored(path, ignoredGlobsList)) { ignored.push(path); continue; }
    const file = buildFile(cwd, path, code === "A" ? "added" : code === "D" ? "deleted" : "modified");
    if (file?.encoding === "utf8" && typeof file.content === "string" && !IMAGE.test(path)) {
      const r = redact(file.content);
      file.content = r.text;
      redactions += r.count;
    }
    changedFiles.push(file);
  }
  const rawDiff = git("diff", "--no-color", "--stat=120", "-p", parent, commit, "--", ...textPathspecs(config.include, ignoredGlobsList));
  const r = redact(rawDiff);
  redactions += r.count;
  return { changedFiles, diff: r.text, redactions, ignored };
}

/**
 * What the next capture would send, computed against the last snapshot without recording anything: the tree is
 * written with the temporary index but the ref is left alone, and no page is opened. Prints a plain report.
 */
async function dryRun(cwd) {
  const whimDir = join(cwd, ".whim");
  const config = readJson(join(cwd, "whim.config.json"));
  if (!config?.endpoint) return "Whim is not tracking this project; /whim init starts it.";
  mkdirSync(whimDir, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
  const env = { ...process.env, GIT_INDEX_FILE: join(whimDir, "index") };
  const gitIdx = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
  let parent = "";
  try { parent = git("rev-parse", "-q", "--verify", REF); } catch {}
  const urls = [].concat(config.urls ?? config.url ?? []).filter(Boolean);
  const lines = [`Would post to ${config.endpoint}${isLocalEndpoint(config.endpoint) ? " (no token needed on localhost)" : ` with ${config.tokenEnv || "WHIM_TOKEN"}`}.`];
  lines.push(`Pages screenshotted when files change: ${urls.join(", ") || "none"}.`);
  const whimignore = ignoredGlobs(cwd).length - ALWAYS_IGNORED.length;
  lines.push(`Always left out: env files, keys, certificates, token files${whimignore > 0 ? `, plus ${whimignore} pattern${whimignore === 1 ? "" : "s"} from .whimignore` : " (add paths to .whimignore for more)"}.`);
  if (!parent) {
    lines.push("No snapshot yet: the first capture records a baseline and sends the prompt alone.");
    return lines.join("\n");
  }
  gitIdx("add", "-A");
  try { gitIdx("rm", "-r", "--cached", "--quiet", "--ignore-unmatch", ".whim"); } catch {}
  const tree = gitIdx("write-tree");
  const commit = git("commit-tree", tree, "-m", "whim: dry run", "-p", parent);
  const { changedFiles, diff, redactions, ignored } = collectChanges(cwd, git, config, parent, commit);
  const size = (f) => (typeof f?.content === "string" ? Buffer.byteLength(f.content, f.encoding === "base64" ? "base64" : "utf8") : 0);
  const kb = (n) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);
  if (!changedFiles.length && !ignored.length) lines.push("Nothing changed since the last snapshot; nothing would be sent.");
  else {
    lines.push(`${changedFiles.length} changed file${changedFiles.length === 1 ? "" : "s"} would be sent (${kb(Buffer.byteLength(JSON.stringify(changedFiles)))} with contents, diff ${kb(Buffer.byteLength(diff))}):`);
    for (const f of changedFiles.slice(0, 40)) lines.push(`  ${f.status.padEnd(8)} ${f.path}${f.content != null ? ` (${kb(size(f))})` : " (too large or binary: path only)"}`);
    if (changedFiles.length > 40) lines.push(`  ... and ${changedFiles.length - 40} more`);
  }
  if (ignored.length) lines.push(`${ignored.length} changed file${ignored.length === 1 ? "" : "s"} left out as ignored: ${ignored.slice(0, 10).join(", ")}${ignored.length > 10 ? ", ..." : ""}`);
  lines.push(redactions ? `${redactions} secret-like string${redactions === 1 ? "" : "s"} would be replaced with [redacted].` : "No secret-like strings found in the diff or file contents.");
  return lines.join("\n");
}

/** Upload queued captures oldest first, removing each one that lands. A capture queued by an older hook gets its project. */
async function drainQueue(cwd, whimDir, config, token) {
  let queued = [];
  try { queued = readdirSync(join(whimDir, "queue")).filter((f) => f.endsWith(".json")).sort(); } catch { return; }
  for (const f of queued) {
    const p = join(whimDir, "queue", f);
    const payload = readJson(p);
    if (!payload) { rmSync(p, { force: true }); continue; }
    payload.project ??= projectInfo(cwd);
    if (await send(config.endpoint, token, payload, whimDir)) rmSync(p, { force: true });
    else break; // the viewer is down or refusing; keep the order and try again next time
  }
}

function queueDepth(whimDir) {
  try { return readdirSync(join(whimDir, "queue")).filter((f) => f.endsWith(".json")).length; } catch { return 0; }
}

/**
 * Keep the upload under `budget` bytes of JSON by dropping what matters least first: the contents of changed
 * images outside explorations/ (a photo added to public/ is not a subject, and the diff still names it), then the
 * largest element screenshots, then exploration images. The prompt, diff and file list always land. What was
 * dropped is noted on the turn so the gap is visible in Whim rather than silent.
 */
function shrink(payload, budget) {
  const size = () => Buffer.byteLength(JSON.stringify(payload));
  if (size() <= budget) return;
  const isExploration = (f) => /(^|\/)explorations\//.test(f.path);
  const hasContent = (f) => typeof f.content === "string" && f.content.length > 0;
  const dropped = { files: [], shots: [] };
  const dropFile = (f) => { dropped.files.push(f.path.split("/").pop()); delete f.content; delete f.encoding; delete f.mime; };
  const largest = (list, pick) => list.filter(pick).sort((a, b) => b.content.length - a.content.length)[0];
  let f;
  while (size() > budget && (f = largest(payload.changedFiles, (x) => hasContent(x) && IMAGE.test(x.path) && !isExploration(x)))) dropFile(f);
  // Pattern instances go before element shots: the sheet still shows the family, then instances, then the sheet.
  for (const p of payload.patterns ?? []) while (size() > budget && p.instances.length > 1) { p.instances.sort((a, b) => b.screenshot.length - a.screenshot.length); p.instances.shift(); }
  while (size() > budget && payload.elements?.length) {
    payload.elements.sort((a, b) => b.screenshot.length - a.screenshot.length);
    dropped.shots.push(payload.elements.shift().slug);
  }
  while (size() > budget && payload.patterns?.length) dropped.shots.push(`${payload.patterns.shift().slug} pattern`);
  while (size() > budget && (f = largest(payload.changedFiles, (x) => hasContent(x) && IMAGE.test(x.path)))) dropFile(f);
  const notes = [];
  if (dropped.files.length) notes.push(`${dropped.files.length} image file${dropped.files.length > 1 ? "s" : ""} too large to upload: ${dropped.files.join(", ")}`);
  if (dropped.shots.length) notes.push(`${dropped.shots.length} screenshot${dropped.shots.length > 1 ? "s" : ""} too large to upload: ${dropped.shots.join(", ")}`);
  if (notes.length) payload.captureError = trimError([payload.captureError, ...notes].filter(Boolean).join("; "));
}

/**
 * Upload with one adaptation: if Whim still rejects the payload as too big, shrink it further and try again,
 * down to the prompt and diff alone. Every failure is written to .whim/last-error.log with Whim's reply, so a
 * silent queue cannot build up unnoticed.
 */
async function send(endpoint, token, payload, whimDir) {
  for (let attempt = 0; attempt < 12; attempt++) {
    let res;
    try {
      const headers = { "content-type": "application/json" };
      if (token) headers.authorization = `Bearer ${token}`;
      res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(payload) });
    } catch (e) {
      logError(whimDir, `upload failed: ${e?.message ?? e}`);
      return false;
    }
    if (res.ok) return true;
    const text = await res.text().catch(() => "");
    logError(whimDir, `upload rejected ${res.status}: ${text.slice(0, 400)}`);
    const tooBig = (res.status === 400 && /too_big|too big/i.test(text)) || res.status === 413;
    if (!tooBig) return false;
    const before = Buffer.byteLength(JSON.stringify(payload));
    shrink(payload, Math.floor(before * 0.7));
    if (Buffer.byteLength(JSON.stringify(payload)) === before) return false; // nothing left to drop
  }
  return false;
}

function trimError(text) {
  if (!text) return null;
  const one = String(text).replace(/\s+/g, " ").trim();
  return one.length > 500 ? one.slice(0, 499) + "\u2026" : one;
}

function note(whimDir, message) {
  try { writeFileSync(join(whimDir, "last-run.log"), `${new Date().toISOString()} ${message}\n`); } catch {}
}

function logError(whimDir, message) {
  try { writeFileSync(join(whimDir, "last-error.log"), `${new Date().toISOString()} ${message}\n`, { flag: "a" }); } catch {}
}

function buildFile(cwd, path, status) {
  if (status === "deleted") return { path, status };
  const full = join(cwd, path);
  if (!existsSync(full)) return { path, status };
  const size = statSync(full).size;
  const image = IMAGE.test(path);
  if (image && path.toLowerCase().endsWith(".svg")) {
    if (size > MAX_TEXT) return { path, status };
    return { path, status, encoding: "utf8", mime: "image/svg+xml", content: readFileSync(full, "utf8") };
  }
  if (image) {
    if (size > MAX_IMAGE) return { path, status };
    const ext = path.split(".").pop().toLowerCase();
    return { path, status, encoding: "base64", mime: `image/${ext === "jpg" ? "jpeg" : ext}`, content: readFileSync(full).toString("base64") };
  }
  if (size > MAX_TEXT) return { path, status };
  const buf = readFileSync(full);
  if (buf.includes(0)) return { path, status }; // binary we don't understand
  return { path, status, encoding: "utf8", content: buf.toString("utf8") };
}

function matches(path, globs) {
  if (!globs?.length) return true;
  return globs.some((g) => globToRe(g).test(path));
}

function textPathspecs(globs, ignored = []) {
  // Keep images out of the unified diff; the files travel separately. Ignored paths never enter it.
  const specs = (globs?.length ? globs : ["."]).map((g) => `:(glob)${g}`);
  const excludes = ignored.map((g) => `:(glob,exclude)${g.includes("/") ? g : `**/${g}`}`);
  return [...specs, ...excludes, ":!*.png", ":!*.jpg", ":!*.jpeg", ":!*.webp", ":!*.gif"];
}

function resolveToken(cwd, name) {
  if (process.env[name]) return process.env[name];
  for (const f of [".env.local", ".env"]) {
    const p = join(cwd, f);
    if (!existsSync(p)) continue;
    const m = readFileSync(p, "utf8").match(new RegExp(`^${name}=(.*)$`, "m"));
    if (m) return m[1].trim().replace(/^["']|["']$/g, "");
  }
  return null;
}


function queue(dir, payload) {
  writeFileSync(join(dir, "queue", `${Date.now()}.json`), JSON.stringify(payload));
}

