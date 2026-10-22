# Whim tasks

Build order from `docs/spec.md`. Six hours. Check items off as they land. If behind, cut from the cut list in order.

## Hour 1: foundation (capture capped at 45 min)

- [x] Scaffold Next.js App Router app, package name `whim`, TypeScript, Tailwind v4, shadcn/ui
- [x] Env: `DATABASE_URL`, `BLOB_STORE_ID` + OIDC (no RW token needed), `WHIM_TOKEN`; AI Gateway auth via OIDC on Vercel
- [x] Neon schema: `turns`, `subjects`, `versions`, `fonts` (Drizzle, `drizzle-kit push`)
- [x] Seed data covering every subject kind
  - [x] Component: sidebar, several versions across turns
  - [x] Asset: logo exploration set, six SVGs from one turn
  - [x] Text: empty-state headline, several revisions
  - [x] Color: palette, token names stable across versions
  - [x] Turns with prompts and summaries that read as real
- [x] Minimal capture hook: prompt + changed text files and images → `POST /api/ingest` with bearer token
  - [x] UserPromptSubmit hook writes `.whim/pending.json`
  - [x] Stop hook snapshots to `refs/whim/snapshots`, diffs against previous, posts payload
  - [x] `whim.config.json` with endpoint, token env var name, include globs
  - [x] `/api/ingest` validates with Zod, writes files to Blob, rows to Neon, returns turn id
  - [x] Upload failure keeps payload locally and retries on next turn
- [x] Stop capture at 45 min; log what is left here

## Hour 2: AI layer

- [x] One structured call per turn via AI SDK + AI Gateway, Zod schema (`generateText` + `Output.object` in SDK v7)
- [x] Input: prompt, truncated diff, changed paths, existing subjects, `data-whim` slugs
- [x] Output: summary + subjects touched (slug, name, kind, parent, change type)
- [x] Stable names: reuse slugs, prefer `data-whim`, nest at most two levels
- [x] Turn status: capturing → summarizing → ready / failed
- [x] Failure path: turn lands with prompt and diff, summary shows a retry
- [~] Subject rename and merge persist and feed future calls: current names are passed in; rename UI is on the cut list, merge not started

## Hours 3–4: core UI

- [x] Sidebar: project name + capture status dot, Live, Subjects by kind with one level of nesting and counts, Shelved, Setup
- [x] Subject view: grid, newest first, siblings from one turn grouped under their prompt
- [x] Hide passed filter
- [x] Cards: preview per kind (image, text ledger, swatch row), version and time, one-line summary, picked/passed badge
- [x] Card actions: Pick, Pass, Remove, Hold, Copy revert prompt, Copy code
- [x] Quiet buttons: ≥3:1 at rest, brighter on hover and focus-within, full strength on touch
- [x] Remove → trash with undo toast; trash kept 30 days
- [x] Revert prompt text with `aria-live` copy announcement
- [x] Keyboard: roving tabindex, arrows, P, X, ⌫, Space, C, B, Esc (G and ⌘K wait on stack view and search)
- [~] Canvas background: built, then removed from the toolbar with the B key on Oct 7. `canvas-control.tsx` is kept, unused, for a quieter home
- [x] Turn view: everything one prompt changed
- [ ] Search (⌘K) across prompts, summaries, copy, subject names (cut)

## Hour 4.5: compare

- [x] Hold versions, then Compare in 2-up
- [x] 3-up (on the cut list)
- [x] Onion skin in 2-up for images and components (on the cut list)
- [x] Picking one pane can pass the rest in one step
- [x] Decided: compare is its own route (`/compare?ids=`), so Esc and the back button leave it cleanly

## Hour 5: snapshots and Live

- [x] 30-minute spike: Playwright screenshots + DOM snapshots per `[data-whim]` element, skip unchanged hashes
  - [x] Fonts fetched once, uploaded to Blob by hash, CSS rewritten, open CORS headers
  - [ ] Fall back to screenshots only if it fights back
- [x] Live column at `/live` for Chrome split view
- [x] States: hook not connected (setup steps with copy buttons), waiting for first turn (listening animation + reduced-motion static), capturing → summarizing → ready, localhost unreachable note, AI failure retry
- [x] Polling for new turns

## Hour 6: polish and write-up

- [x] Accessibility pass: keyboard walk-through, focus visibility, screen reader labels, reduced motion
- [x] Performance pass: no layout shift, no `transition: all`, grid fast with many cards
- [ ] End-to-end install test in a fresh project: clone Whim, run it, paste the Setup prompt into Claude Code in another project, send one prompt, see it land. Not yet done; everything so far was tested on Whim tracking itself.
- [ ] Write-up from `docs/decisions.md` (debrief notes are in the final session summary)
- [x] Deploy to Vercel

## Cut if behind, in order

1. [x] Search (cut)
2. [ ] Onion skin
3. [ ] 3-up compare
4. [ ] Subject rename

## Stretch, in order

1. [ ] Stack view (Time Machine), G toggles grid and stack
2. [ ] Typography tokens as a subject kind
3. [ ] In-app Whim panel

## Left over from the UI, compare, and snapshot spike

- [ ] Live markup is only in Compare (M key). Cards still show screenshots; a per-card toggle would be cheap now that `/api/dom/:id` exists.
- [ ] DOM snapshots capture the element's HTML plus the page CSS, with root classes copied so next/font variables resolve. Images inside snapshots still point at the tracked app's origin.
- [ ] Element capture only runs when a turn changed at least one included file. It now opens every page in `urls`. Element states, widths, and dark mode remain out of scope.
- [ ] Removed versions have no trash view and no 30-day sweep yet. They are hidden and keep `removed_at`.
- [ ] Subject rename UI not built (cut). Names from the AI stay editable in the database only.
- [ ] App has no dark mode. The canvas presets are off the toolbar, so there is no dark surface to judge on right now.

## Left over from the Oct 7 UI pass

- [ ] Grid cells are 256px minimum, auto-fill, aligned to the top; no cell-size control yet.
- [ ] Screenshot width and height are not stored, so image cards cannot reserve their box before load. Store dimensions at ingest to remove the shift.
- [x] Summaries were rerun under the new prompt on Oct 7.
- [ ] Text versions the model created before Oct 7 have no copy and stay hidden; a rerun fills copy only when it is in that turn's diff.
- [ ] The group-by-turn header is gone from the subject grid. The turn is reachable from the time on each card.
- [x] Code-only versions are hidden everywhere and no longer counted in the sidebar.
- [ ] Element versions pruned by the AI layer are deleted, not trashed. A turn whose summary fails keeps every element version until a retry.
- [ ] The Tracker seed was removed on Oct 7; `pnpm db:seed` restores it without touching Whim's own history.

- [ ] The Turbopack dev server sometimes keeps serving a stale `globals.css` after edits (seen three times on Oct 7). Restarting `pnpm dev` fixes it; nothing in the app is affected.

- [x] Duplicate posts: a Stop with nothing changed since the last snapshot now records nothing, and prompts sent mid-turn are collected rather than overwritten, so the work is attributed to everything that was asked.

- [x] Setup prints the full `WHIM_TOKEN` only on localhost, or when `WHIM_SHOW_TOKEN=1` says the deployment is protected; otherwise it is masked. Deployment Protection still needs an `x-vercel-protection-bypass` header in the hook to coexist with ingest.

- [x] Uploads were silently rejected for an hour on Oct 7 (a 6 MB screenshot of the Live feed failed validation and took the whole prompt's payload with it). The hook now clips elements taller than 1600px and skips screenshots over 2.5 MB. The hook now logs every rejection, shrinks and retries on a size rejection, and reports its queue depth, which Live shows in red.

## Left over from the AI layer

- [ ] AI Gateway team is on the free tier: every Claude model is blocked. Sonnet 5.5 is primary with gateway fallbacks to gpt-5.2 and gemini-2.5-flash. Top up credits to get Claude summaries.
- [ ] Merge subjects (fold one slug into another) is not built.
- [ ] `data-whim` slugs are read from the diff only; the Playwright spike should also pass the slugs found on the page.

## Left over from capture (filled in at the 45-minute mark)

- [ ] First snapshot in a repo has no parent, so its changed-file list is empty. Decide whether the first turn should treat every included file as added, or stay empty (current).
- [ ] Ingest only creates versions for convention files (`explorations/**`, `copy.json`, `*.md`). Code changes land on the turn (diff + paths) and wait for the AI layer to name subjects.
- [x] Turns from the hook now get summarized after the ingest response via `after()`; failures go to `failed` and `POST /api/turns/:id/summarize` retries
- [x] Setup is a download (`/api/setup/hook`, a tar of `hook/*.mjs`) plus one prompt for Claude Code that installs the hook, config, settings, and CLAUDE.md snippet.
- [ ] Hook sends SVGs as text, PNG/JPG/WebP/GIF as base64, skips files over 200KB text / 2MB image. No tests.
- [ ] Repo has no commits and no remote. Setup and the README point at `https://github.com/diklein/whim` (override with `NEXT_PUBLIC_WHIM_REPO`); create that repo and push before sharing a deployment, or the hook URLs in the setup prompt will 404.

## Productize (Oct 22): plugin and local-first

Field test of `/whim init` on a real project: `docs/init-report-vignelli-2026-10-22.md`. Its findings drove the items marked Oct 22 below.

Plan and reasons in `docs/productize.md`. Nobody pays; local-first; the Vercel stack stays for the deployed path.

- [x] Plugin skeleton in `plugin/` (the root marketplace points there so an install copies no `node_modules`): `plugin.json` with no required `userConfig`, `hooks/hooks.json` (exec form, Stop async, SessionStart async browser install, hooks no-op without `whim.config.json`), `skills/conventions/SKILL.md` hidden from the slash menu so `/whim` is unambiguous
- [x] `/whim` command: port from the dev script, routes, include, config, gitignore, `git init` when missing, tag count, two-second dev URL probe with title; nothing installed, nothing asked. Starting the viewer is done once it has booted once on the machine; a fresh machine still needs the clone, which waits on `whim-design`
- [x] SessionStart: one-line install notice (a toast, once per machine, in an untracked project), browser install in the background
- [x] Status line: hooks module with `$.ui.status` showing tracking, last capture, capturing, paused, queued; cleared in untracked projects; `/whim pause|resume|status` answered by the module
- [x] Viewer awareness (from `docs/viewer-report-vignelli-2026-10-22.md`): the viewer records itself in `~/.whim/viewer.json` on boot; init, status, session start and the status line probe its origin; the plugin starts it from the known checkout when it is down; the queue message names the command
- [x] Next.js 16.4.2 (critical advisory on 16.4.0; the dev command stopped once to say so)
- [x] `/whim untrack`: removes config, `.whim/`, the snapshot ref and the gitignore line; tags and viewer history stay; plugin removal is `claude plugin uninstall whim@whim`
- [x] Pause and resume: `/whim pause`, `/whim resume`, and the viewer's project tile (writes the same `.whim/paused`, runs the same baseline on resume); hooks exit early; "Paused" in the sidebar status and the status line
- [x] Setup page becomes a status page on localhost: viewer, plugin, labels, browser, tracked projects with hook state, each with its fix; deployed keeps the token steps, rewritten for the plugin flow
- [x] Browser install into `~/.whim/browser` on SessionStart (async, background); capture resolves Playwright from the project or from there; nothing added to the tracked project
- [~] Zero-config capture: init lists static routes as `urls` and picks `include` from existing folders; an untagged page is a warning with its title; primitives (buttons, fields) are captured untagged as pattern subjects with contact sheets, and the pages the diff touched are captured too (Oct 22, verified in Vignelli: a border-radius change gave a Button card from / and /controls); full-page and landmark fallback captures still open; photo-heavy projects need per-file uploads and JPEG screenshots (see the Oct 22 note below)
- [x] `projects` table, `project_id` on turns, subjects and versions, slug unique per project, hook sends the project, ingest creates it, every read scoped, sidebar switcher with a cookie; one-time `scripts/db-migrate-projects.mjs`. Per-project tokens not built (local mode has none; deployed mode keeps the one `WHIM_TOKEN`)
- [x] Secret filter on diff, files, prompt and reply (`plugin/hook/whim-secrets.mjs`); env files, keys and certificates always skipped; `.whimignore`; `/whim dry-run`
- [x] `last_assistant_message` travels as `response` on the turn; it is the summary when no model is available, with data-whim tags as subjects
- [~] End-to-end on a fresh `create-next-app`: config as init writes it, hooks, screenshot through `~/.whim/browser`, packaged viewer on PGlite, summary through `claude -p`, all verified Oct 22 from a script; `/whim init` itself was last run by hand in Vignelli
- [x] MIT license, README rewritten for local-first, `.env.example`; the untracked `src/lib/studio-*`, `src/videos`, `whim-launch` folders are excluded in `tsconfig.json` (they are not deleted)
- [x] PGlite behind the Drizzle schema (`src/db/index.ts`, migrations in `drizzle/`), disk file store behind `putFile`/`fetchStored` (`src/lib/store.ts`, `/api/file/<key>`)
- [~] `whim-design` package built (`pnpm package`: standalone build as `app.tgz`, `bin/whim-design.mjs` with `start` and `status`, unpacks to `~/.whim/viewer/<version>`); the plugin starts it when it is on PATH; publishing to npm is the one step left (`npm publish dist/whim-design`)
- [x] Local AI chain in `src/lib/model.ts`: AI Gateway, then `claude -p --json-schema --setting-sources ""` from `~/.whim/model`, then none
- [~] Deploy Button in the README with Neon (integration) and Blob `stores`; not yet clicked through
- [ ] Launch: Show HN with the video, plugin marketplace, community lists
- [ ] Photos (Oct 22, from the Art Vandelay site): a turn that adds a folder of photos under `public/` sends their bytes for nothing (only `explorations/` images become subjects) and trips the 4.5 MB body limit, and a photo-heavy element's 2x PNG can pass 2.5 MB and be dropped. Plan: upload files one request at a time after the turn lands (`/api/ingest/files?turn=`), so no single body carries them; JPEG at quality 80 for an element whose PNG is over 1 MB; images outside `explorations/` become asset subjects grouped by folder; `.whimignore` for photo folders that are not design
