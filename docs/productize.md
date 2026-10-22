# Productizing Whim

Oct 22, 2026 · research notes and the plan. `docs/spec.md` says what Whim is today; this says what it takes to put it in strangers' hands.

## Decisions (Oct 22)

- Whim stays Whim. The site is `whim.diklein.com` or `diklein.com/whim`.
- Nobody pays. No hosted tier, no billing, no sponsors. Whim runs locally, or the user brings their own Vercel Blob and Neon by deploying the repo.
- The Vercel stack stays. Local mode swaps the storage underneath it, not the app.
- Priority: a Claude Code plugin and local-first capture.
- Whim never ships or proxies a model key. AI labels run on the user's own credentials: their Vercel AI Gateway (OIDC on their deployment, or their gateway key locally) or their Claude Code subscription through `claude -p`. There is no Whim-side key, no relay, and no usage that lands on the maker's bill.

## Why this is worth doing

Every vibecoding tool keeps a chronological, whole-project checkpoint list: Lovable, v0, Bolt, Replit, Figma Make, Cursor, Claude Code (`/rewind`), Kombai. None captures a screenshot per prompt, none organizes history by UI subject, none has a visual compare. Codex removed `/undo` in January 2026 and users are asking for it back. The nearest indie tools (YOYO, Vibe Backup, DesignLock) snapshot code without pictures.

The complaints are current and specific: "restore checkpoint permanently destroys change history" (Cursor forum, Aug 2025), "a prompt reset my version back to 1, I cannot get back to a previous working state" (v0, Jun 2025), "previously stable components are modified without request" (Cursor, Apr 2026). Lovable's own docs suggest the workaround "Bring back the pricing section from before the redesign." That sentence is Whim's revert prompt.

Local-first is also what grows in this niche. ccusage and Claude Code Usage Monitor (8.8k stars) are local, one-command tools. Vibe Kanban ran a hosted free tier with thousands of daily users and shut down in April 2026.

## What is in the way today

- **One project per install.** No project column anywhere; one global `WHIM_TOKEN`; the sidebar name comes from an env var. A solo user has several vibecoded projects.
- **No pictures without tags and Playwright.** An untagged project gets diffs and summaries but no screenshots. Playwright has to be installed in the tracked project.
- **Install is six steps.** A pasted prompt fetches three unpinned files from raw `main`, asks for the token mid-run, edits settings, appends CLAUDE.md, installs Playwright.
- **Never tested on a fresh project.** The end-to-end install item in `TASKS.md` is still open. Everything so far is Whim tracking itself.
- **Storage is cloud-only.** Neon and Blob are required even to run on localhost, and Blob writes are public.
- **The diff can carry secrets** that live outside `.env`.

## The design

### Distribution: a Claude Code plugin in this repo

- `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `hooks/hooks.json`, `skills/whim/SKILL.md`, `commands/whim.md`. Install is `claude plugin install whim --marketplace diklein/whim`. No review, no registry.
- `hooks/hooks.json` registers `UserPromptSubmit` and `Stop` against `${CLAUDE_PLUGIN_ROOT}/hook/*.mjs` in exec form (`command` plus `args`, no shell). The Stop hook runs `async: true` with `statusMessage: "Whim capturing"` so it never holds the turn.
- `SessionStart` hook: start the local viewer if it is not running, and install the headless browser into `${CLAUDE_PLUGIN_DATA}` on first run (one download, survives plugin updates). Nothing is installed into the tracked project.
- The conventions (tag UI with `data-whim`, explorations folder, palette JSON, copy files) move from CLAUDE.md into the skill. Plugins do not load a CLAUDE.md.
- `userConfig`: `endpoint` (default `http://localhost:3200/api/ingest`) and `token` (`sensitive`, keychain). Local mode needs no token; the viewer only checks one when `WHIM_TOKEN` is set.
- `/whim` command: status, queue depth, open the viewer, re-run capture for the last turn.
- Pin the hook to the plugin version. The raw-`main` download and the setup prompt go away.

### Onboarding: nobody is asked for a key

1. **Install.** `claude plugin install whim --marketplace diklein/whim`. The plugin declares no required `userConfig`, so Claude Code asks nothing. Hooks run in every session but do nothing in a project without a `whim.config.json`.
2. **First session.** SessionStart prints one line: "Whim is installed. Run /whim in a project to track it." It installs the headless browser into `${CLAUDE_PLUGIN_DATA}` in the background, once.
3. **`/whim` in a project.** A slash command is a prompt to Claude: find the dev URL in `package.json`, write `whim.config.json`, gitignore `.whim/`, start the viewer with `npx whim-design` if it is not running, open `localhost:3200`, report. It asks only for the dev URL when it cannot tell. No token in local mode.
4. **Capture.** The Stop hook posts each prompt to the viewer. Labels run through `claude -p`, the CLI the user is already logged into, so the model needs no key. One Haiku-sized call per prompt comes out of their subscription usage; Setup says so and offers a gateway key as the alternative.
5. **Setup becomes a status page.** Browser installed, viewer running, model source (Claude Code subscription, gateway key, none), tracked projects, queue depth. Each missing piece shows the one command that fixes it. A key is typed only on the user's own Vercel deployment, through `vercel env`, and even there AI Gateway works through the deployment's own token.

### Pause and resume

- Per project: `/whim pause` and `/whim resume` in Claude Code, and a Pause control in the viewer sidebar next to the capture status. Both write the same flag, `.whim/paused`, so they cannot disagree. `~/.whim/paused` pauses every project at once.
- Both hooks check the flag first and exit: no prompt saved, no snapshot, no screenshots, no upload, no model call.
- Resume takes a silent baseline snapshot without recording a turn, so the first tracked turn after a pause shows only its own changes rather than everything that happened in between.
- The sidebar status reads "Paused" instead of the last capture time. SessionStart says "Whim is paused in this project" once per session and nothing more.
- No one-shot skip marker: Reject and Remove already cover a capture that was not wanted.

### Status line

The plugin carries a small hooks module next to its command hooks. The module calls `$.ui.status(text)`, which puts one entry on Claude Code's status line and clears it with `undefined`. States: `Whim ● tracking` or `Whim ● last capture 2m ago` when idle; `Whim ◌ capturing` while the Stop hook runs; `Whim ○ paused`; `Whim ! 2 queued` when uploads failed. In a project that is not tracked the entry is cleared, so Whim never nags. No toasts after a capture. The same module registers `/whim` and answers `pause`, `resume` and `status` itself, so those are instant; the capture stays in the two command hooks.

### Local-first storage: PGlite and files on disk

- Local database is PGlite (Postgres in WASM, from the Neon team) at `~/.whim/db`. Drizzle ships a `pglite` driver, so the schema, queries and `drizzle-kit push` stay as they are. One schema, two drivers, chosen by whether `DATABASE_URL` is set.
- Local files go under `~/.whim/files/<hash>` behind a small `put`/`get` interface with two implementations: disk and Vercel Blob. Served by the existing `/api/dom` and `/api/font` routes plus a `/api/file/:hash` route.
- The viewer stays the single writer. The hook posts to the viewer, local or deployed, and queues on failure exactly as it does now. PGlite allows one process at a time, so the hook never opens the database itself.
- Deployed mode is unchanged: deploy the repo to Vercel with Neon and Blob from the Marketplace, set `WHIM_PASSWORD` and `WHIM_TOKEN`. A Deploy Button with `stores` provisions both in one click.

### Running the viewer

- `pnpm dev` keeps working for people who clone. For everyone else, publish `whim-design` (the name `whim` on npm is taken) containing the Next standalone build: `npx whim-design` starts on 3200 against `~/.whim`. The built app ships in the package rather than a launcher that clones and builds on first run: a larger package, but an instant first start and no git or pnpm on the user's machine. The plugin's SessionStart hook calls it.
- The 4.5 MB payload cap, the public-blob concern and the password gate only apply to deployed mode.

### AI labels on the user's own credentials

No key is ever baked into Whim or routed through the maker's account. On a user's own Vercel deployment, AI Gateway authenticates with that deployment's OIDC token, so the spend is theirs. Gateway OIDC auth only exists on Vercel. Locally, in order: `AI_GATEWAY_API_KEY` if set; otherwise `claude -p --json-schema` with the same schema, using the user's Claude Code subscription (verified Oct 22: returns a `structured_output` object matching the schema, 3.4 s on Haiku from an empty directory with `--setting-sources ""`, so it never loads the tracked project's context); otherwise no model call, with the Stop hook's `last_assistant_message` as the summary and the deterministic file mapping for subjects. Capture never depends on a model.

### Capture on untagged projects

- No tags: full-page screenshot of each configured URL, plus auto-discovered landmarks (`header`, `nav`, `main`, `aside`, `footer`, sections with an `id`) as subjects. Tags stay the upgrade; the skill keeps teaching the agent to add them.
- `urls` default to the dev server found in `package.json` scripts, with the plugin asking once if it cannot tell.
- Secret-pattern filter on the diff and changed files, a `.whimignore`, and `/whim dry-run` that prints what would be sent.

### Projects

- `projects` table (id, slug, name, token hash, created_at), `project_id` on turns, subjects, versions and fonts. Subject slugs become unique per project.
- The hook identifies the project by its git root; the viewer creates it on first ingest. A switcher at the top of the sidebar replaces `WHIM_PROJECT_NAME`.

### Other agents, after Claude Code

Codex CLI, Gemini CLI, Copilot CLI, Cursor, Windsurf and Kiro all run a command with JSON on stdin at prompt submit and turn end; only the event names and payload keys differ. The hook reads `prompt`, then `prompt_response` or `last_assistant_message`, whichever exists. `npx whim-design init` writes each agent's config file. Not before the plugin is solid.

Browser builders (Lovable, Bolt, Replit) sync to GitHub, and Vercel fires `deployment.succeeded` with the preview URL, so a GitHub App plus deploy webhook could feed Whim without a hook. Parked.

## Build order

### 1. A stranger can install it

1. Plugin skeleton in this repo; hooks referenced through `${CLAUDE_PLUGIN_ROOT}`; skill carries the conventions; `/whim` command.
2. Browser install into `${CLAUDE_PLUGIN_DATA}`; remove the Playwright requirement from the tracked project.
3. Zero-config capture: full page and landmarks when no tags; default `urls`.
4. Projects table and switcher.
5. Secret filter, `.whimignore`, dry-run.
6. `last_assistant_message` fallback summary.
7. End-to-end test on a fresh Next.js project with the plugin and nothing else. Fix what breaks.
8. MIT license, `.env.example`, README that starts with the plugin install line. Gitignore or move the untracked `src/lib/studio-*` and `whim-launch` folders.

### 2. Local-first

1. PGlite driver behind the existing Drizzle schema; disk file store behind a `put`/`get` interface.
2. `whim-design` on npm: `start`, `status`, later `init`. SessionStart hook starts it.
3. Local AI chain: gateway key, `claude -p`, none.
4. Deploy Button for the bring-your-own-Neon-and-Blob path.

### 3. Launch

Show HN with the Remotion video in `whim-launch`, the plugin marketplace, `anthropics/claude-plugins-community`, awesome-claude-code, r/ClaudeAI, r/vibecoding.

### 4. With pull

- Drift on picked versions: a pick is an approval; when a later turn changes that subject's element hash, Live says so. Same data, one new sentence.
- Other agents through `whim-design init`.
- Search, trash view and sweep, subject rename and merge, stack view.

## Status, Oct 22 evening

Built and verified on this machine: the plugin (init, status, pause, resume, dry-run, untrack, status line, welcome toast, browser install, viewer start), projects, PGlite and the disk store behind the existing schema, the label chain (gateway, `claude -p`, none, with `last_assistant_message` as the no-model summary), the secret filter with `.whimignore`, pause from the viewer, the local status page, `.env.example`, and the `whim-design` package (`pnpm package`), which ran a fresh `create-next-app` capture end to end: hook in two seconds, screenshot through `~/.whim/browser`, files on disk, summary from Haiku through the Claude Code login, no key anywhere.

Not done: publishing `whim-design` to npm (one `npm publish dist/whim-design`), clicking the Deploy Button through once, the photo-heavy project fixes (per-file uploads, JPEG fallback, assets outside `explorations/`), other agents, and the launch.

## Still open

- Retention on disk: a default cap for `~/.whim` and what the sweep removes first.
