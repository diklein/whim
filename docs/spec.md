# Whim spec

Oct 6, 2026, as built through Oct 12 · David Klein

## Principles

Whim tracks how a project's design evolves, prompt by prompt, so going back is a click, not a guess.

- **Capture is deterministic; AI sits on top.** Hooks and git record what happened. AI writes summaries and names subjects, and every label is editable.
- **History stays quiet.** It shows up when asked for and is never pushed at the user.
- **Nothing disappears by accident.** Reject shelves a version; Remove sends it to a trash with undo.
- **One project, one person.** No accounts, teams, or analytics.

## Setup

Setup is a viewer and a plugin, and nothing to configure. The viewer is `npm i -g whim-design && whim-design start` (or `pnpm dev` in a clone); with no environment variables it keeps everything under `~/.whim`. Whim's capture hook ships as a Claude Code plugin from this repo: `claude plugin marketplace add diklein/whim && claude plugin install whim@whim` once, then `/whim init` inside the project to track. The first session after the install shows one toast, once per machine, saying to run `/whim init`. The plugin lives in `plugin/` (the marketplace manifest at the repo root points there, so an install copies only that folder). It carries the capture scripts (`plugin/hook/*.mjs`), a hooks module (`plugin/hooks/register.ts`) for the status line and the `/whim` command, and a `conventions` skill that Claude loads when it edits UI in a tracked project; the skill is not a slash command, so `/whim` can only mean the plugin command.

`/whim init` finishes in about a second and installs nothing. It reads `package.json` for the dev port (the `-p` in the dev script, else the framework's default), lists the static routes under `app/` or `pages/` as `urls` (dynamic segments skipped, eight at most), picks `include` from the folders that exist, writes `whim.config.json`, gitignores `.whim/`, runs `git init` when there is no repository, counts files that already carry `data-whim`, and probes the dev URL for two seconds to report whether anything answers and with what title, so another app on the port is visible. The only slow step, the browser, is not init's: a SessionStart hook installs Playwright and Chromium once into `~/.whim/browser` in the background, capture resolves Playwright from the project or from there, and until it lands each turn carries a note saying screenshots are off. `whim.config.json` holds `urls` (the localhost pages to screenshot), `endpoint` (the viewer's ingest URL, `http://localhost:3200/api/ingest` by default), `tokenEnv` and `include` (globs for files worth tracking). On localhost no token is needed; a deployed viewer requires `WHIM_TOKEN`. The hooks do nothing in a project without a `whim.config.json`, so no `.whim/` folder appears anywhere else.

The viewer is a separate app. On boot a local viewer writes `~/.whim/viewer.json` (its directory, URL and pid, from `src/instrumentation-node.ts`). The plugin probes the viewer's origin, taken from the configured endpoint, at init, at status, at session start in a tracked project, and every 30 seconds for the status line; when nothing answers and the checkout is known it starts the dev command there, detached, logging to `~/.whim/viewer.log`, and waits up to twelve seconds for an answer. The dev command runs twice because Next.js stops once to print a security advisory. A packaged viewer records its own start command (`whim-design start`) in that file; the first time, before any viewer has run, init names both ways to get one. `/whim status` reports pages, the viewer's state, the browser's state, last capture and queue depth, with the command that drains the queue. `/whim pause` writes `.whim/paused` and both hooks exit early until `/whim resume`, which also records a silent baseline snapshot so the next capture shows only its own changes. `~/.whim/paused` pauses every project. The viewer's project tile offers the same Pause and Resume when the project's folder is on the viewer's machine; it writes the same flag and runs the same baseline with its own copy of the hook. The hook drains its upload queue at the start of every run, so a capture that failed to upload lands on the next Stop even when that turn changed nothing; a capture queued by an older hook is given its project on the way out. `/whim dry-run` prints what the next capture would send: the endpoint, the pages, every changed file with its size, the files left out as ignored, and how many credential-shaped strings would be replaced. The hook never sends env files, keys, certificates or token files whatever `include` says; `.whimignore` (one glob per line) adds paths; the prompt, the agent's reply, the diff and text file contents pass through a pattern filter (`plugin/hook/whim-secrets.mjs`) that replaces private keys, cloud and API tokens, JWTs, connection-string passwords and `key=value` secrets with `[redacted]`, and the turn's capture note says how many. `/whim untrack` undoes init: it removes `whim.config.json`, `.whim/`, the `refs/whim/snapshots` ref and the gitignore line, and leaves the tags in the code and the history in the viewer alone. The plugin itself is removed with `claude plugin uninstall whim@whim`; the shared browser is `~/.whim/browser`. Claude Code draws a plugin's pinned line with a warning glyph and the plugin's name, so the plugin pins one only while something is happening or wrong: `Capturing`, `2 queued`, `Capture failed`, `Viewer down`, `Starting viewer` or `Installing browser`, read from `.whim/state.json`, which the Stop hook writes on every path including its own failure. The quiet states live in the user's own status line: `plugin/statusline/whim-status.sh <dir>` prints `whim ● 2m ago`, `whim ● tracking`, `whim ◐ capturing`, `whim ⏸ paused`, `whim ↑ 2 queued` or `whim ✕ failed` from the same files with no network and no dependencies, and nothing in an untracked folder. A page that loads with no `data-whim` element is a warning on the turn, with the page title, not a silent success.

The conventions in the skill:

```
- Tag each meaningful piece of UI with data-whim="<slug>" (for example sidebar, logo, new-project-cta). Keep slugs stable.
- Save explorations in /explorations/<subject>/, one file per variant.
- Save palettes as JSON in /explorations/palette/: {"name": "...", "colors": {"primary": "#d70000"}}
- Keep UI copy you are iterating on in .md files or copy.json.
```

On localhost the viewer's Setup page is a status page: the viewer and where its data lives, the plugin install commands, where labels come from, the browser's install state, and every tracked project with its hook state (paused, capturing, last capture, queued uploads, last error), each with the one command that fixes what is missing. A deployed viewer's Setup page keeps the three things only it knows: the plugin commands, its ingest URL for `endpoint`, and its token for the project's `.env.local`. This repo tracks itself through the installed plugin.

## Capture pipeline

Each Claude Code prompt becomes one turn, so the unit of history is a prompt and the work it produced. The word in the interface is "prompt"; "turn" is hook and database vocabulary.

1. **Prompt submitted.** The UserPromptSubmit hook appends the prompt to `.whim/pending.json`. Several prompts sent before the agent stops are kept, in order, and attributed together.
2. **Turn ends.** The Stop hook runs the rest. A Stop with nothing changed since the last snapshot records nothing.
3. **Snapshot.** The hook records the whole project to `refs/whim/snapshots` without touching the working branch, using a temporary index (`GIT_INDEX_FILE`, `git add -A`, `git write-tree`, `git commit-tree`, `git update-ref`). This catches every changed file, whichever tool made it. A diff against the previous snapshot lists what changed; the diff is capped at 300 KB, text files at 200 KB and images at 2 MB.
4. **Element capture.** If Playwright resolves from the tracked project, the hook opens every page in `urls` and, for each `[data-whim]` element, saves a 2x screenshot clipped to 1600 px tall, plus a DOM snapshot: the element's rendered HTML, the page's CSS and the `html` and `body` classes, so old versions display as live markup. An element seen on an earlier page is not captured again, and an element whose screenshot hash is unchanged is skipped. Fonts referenced by `@font-face` are fetched by the hook and shipped by content hash. Without Playwright, capture is skipped silently.
5. **Ingest.** The hook posts the prompt, diff, changed files, screenshots, DOM snapshots and fonts to `/api/ingest` with a bearer token. Files go to Vercel Blob; rows go to Neon. Convention files map to subjects before any AI runs: `explorations/<subject>/` is that subject, palette JSON is the palette, and `.md` and `copy.json` files are text. If the upload is rejected, the hook logs Whim's reply to `.whim/last-error.log`, drops the largest screenshot on a size rejection and retries, and queues the payload for the next turn; Live shows the queue depth in red. Hook errors never block a Claude Code turn.
6. **Summarize.** Ingest answers the hook, then the AI layer runs in `after()`. The turn moves capturing, then summarizing, then ready or failed.

Beyond tagged elements, the hook captures UI primitives on every page it opens: `button` and `[role="button"]`, `<a>` elements that render as buttons (a visible border or a non-transparent background by computed style, at most 480 by 96 px, no image inside, under 80 characters of text, so a bordered card that is one big link stays a component), `input` by type, `select` and `textarea`. Whim's own UI and the Next.js overlay are skipped. Each family is a pattern with a reserved slug; its instances are screenshotted, identical renders collapse with a count, and the hook also renders a contact sheet of the distinct instances in the browser. The payload carries them as `patterns`, apart from `elements`. The pages captured are the configured `urls` plus the routes of the page files the diff touched (`app/controls/page.tsx` is `/controls` on the first configured origin; `plugin/hook/whim-routes.mjs`); a dynamic route is screenshotted at the first configured URL that fits it, else at the first same-origin link to it found on the pages already captured (`/lab/[mode]/[motion]/[palette]` resolves from a variant card's link), and only when nothing fits does it become a note on the turn naming the file and an example URL to add. `urls` stays optional.


## AI layer

One structured call per turn through the AI SDK and AI Gateway: `generateText` with `Output.object` and a Zod schema. The model is `WHIM_MODEL` (default `anthropic/claude-sonnet-5.5`) with gateway fallbacks from `WHIM_FALLBACK_MODELS` (default `openai/gpt-5.2,google/gemini-2.5-flash`).

- **Input:** the prompt, the truncated diff, changed file paths, the existing subjects (slug, name, kind, parent), the `data-whim` slugs found on the captured pages and in the diff, and which captured elements rendered differently this turn.
- **Output:** a summary of the visible design change in under 12 words, plus each subject touched, with slug, name, kind (component, pattern, text, color, asset), parent slug, change type (copy, color, layout, feature, asset), a per-version note, the copy for text subjects, and a code snippet copied verbatim from the diff or null.
- **Rules:** reuse existing slugs; a component subject needs a `data-whim` slug behind it, so the model names existing subjects and convention-file subjects but never invents one; copy nests under the component that contains it; nest at most two levels. A behavior-only turn is summarized as "No visible design change." and does not show in Live.
- **After labeling:** element versions for subjects the model did not claim are deleted, since element capture fires on any pixel change. Subject recency and counts are recomputed from the versions table.
- **Failure:** the turn lands with its prompt and diff, status `failed`, and every card offers a retry through `POST /api/turns/:id/summarize`.

The model's subjects pass through an attribution step before anything is written (`src/lib/attribute.ts`). The prompt lists the pattern slugs the capture saw ("## Pattern slugs on the page") and says that styling is a design change even when copy also changed. A new component with no `data-whim` slug behind it lands, in order: on the primitive pattern whose tag the diff's hunk sits on (a `<button>`, `role="button"`, a button-styled `<a>` or `<Link>`, a field by tag); else on its tagged parent, whose screenshot already shows it; else it is kept as is and the turn's capture note says it was not placed. Two subjects landing on one slug merge, notes joined. Pruning (`planPrune`) deletes an element screenshot the model did not claim, but keeps a pattern version while the diff touched a UI file; a pattern is pruned only when the diff is empty or touched no UI file. Unit tests in `src/lib/attribute.test.ts` and `src/lib/patterns.test.ts` (`pnpm test`).


## Data model (Postgres: PGlite locally, Neon deployed)

Subjects of kind `pattern` sit in their own sidebar group, Patterns, with the same counts and version pages as components. Five tables: projects are the tracked folders, turns are the "when," subjects are the "what," versions join them, and fonts are stored once for every snapshot. One Drizzle schema behind two drivers (`src/db/index.ts`): with `DATABASE_URL` set, Neon over HTTP, synced with `drizzle-kit push`; without it, PGlite (Postgres in WASM) in `~/.whim/db`, which applies the generated migrations in `drizzle/` on first open. Files follow the same switch (`src/lib/store.ts`): Vercel Blob when a store is configured or on Vercel, else `~/.whim/files/<key>` served by `/api/file/<key>`; rows store whichever URL came back. Every turn, subject and version belongs to one project (`project_id`, cascade on delete); a subject's slug is unique within its project, so two projects can both have a `sidebar`. The hook names its project from `package.json` (slug, display name, directory) and ingest creates it on first contact; a hook that sends none lands in a project called "default". An install from before projects runs `scripts/db-migrate-projects.mjs` once, which moves existing rows into a project named from `WHIM_PROJECT_NAME` (default "Whim").

| Table | Columns | Notes |
| --- | --- | --- |
| `projects` | id, slug, name, dir, created\_at, last\_captured\_at | `slug` is from the package name, else the folder name. `dir` is where the hook runs, null for a deployed viewer. |
| `turns` | id, project\_id, prompt, response, summary, snapshot\_sha, status, diff, changed\_paths, capture\_note, created\_at | Status is capturing, summarizing, ready or failed. `response` is the agent's last message of the turn (from the Stop hook, 4,000 characters at most), the summary when no model is available. The diff and paths stay on the row so the AI layer can retry from the database. `capture_note` says why element capture did not run, for example localhost unreachable. |
| `subjects` | id, project\_id, slug, name, kind, parent\_id, last\_changed\_at, change\_count, pages | Kind is component, pattern, text, color or asset. `pages` lists the configured pages the subject was last seen on. |
| `versions` | id, project\_id, subject\_id, turn\_id, blob\_url, dom\_snapshot\_url, text\_content, code\_snippet, file\_path, image\_hash, width, height, change\_type, status, removed\_at, note, created\_at | `blob_url` is the screenshot or image; `dom_snapshot_url` is the saved HTML and CSS. `width` and `height` let a card reserve its box before the image loads. Status is none, picked, passed or removed; the interface says Rejected for passed. |
| `fonts` | hash, blob\_url, family | Each font file is stored once and shared by every snapshot. |

A pattern version's `image_hash` is the composite hash of its distinct instance renders (`src/lib/patterns.ts`), recomputed by the viewer; a family whose set of renders is already stored gets no new version, so a pattern that flips back to an earlier state is a repeat. Its `blob_url` is the contact sheet. An exploration set is the versions that share a subject and a turn, so siblings from one prompt need no extra table. DOM snapshots and fonts are served through Whim (`/api/dom/:id`, `/api/font/:hash`) with a scripts-off CSP, not straight from Blob or disk. Reads are cached with `use cache` under one tag and invalidated on every write.

## Navigation and screens

Whim has two axes: subjects (what changed) and turns (when). The sidebar is the shadcn sidebar block, top to bottom:

- **Identity tile** with the current project's name and the hook status under it. With more than one tracked project the tile is a menu that switches between them; the choice is kept in a cookie for a year, and without one the viewer shows the most recently captured project. Every read on every screen is scoped to the current project. The hook status: Not connected, in red, until the first capture; Capturing… while a turn is in progress; otherwise when the last capture landed ("Last capture 2 h ago"). Whim cannot see the hook, so it never says Connected.
- **Live:** the feed of prompts.
- **Subjects,** grouped by kind in collapsible sections (Components, Text, Colors, Assets), with children nested one level and a count per subject. Only subjects with a version that renders are listed. Copy nests under the component that contains it; the Text section holds copy that lives in no tagged element.
- **Shelved** and **Setup** in the footer.

Before anything is captured, the sidebar is a welcome and Live redirects to Setup. On phones the sidebar is a sheet behind a Menu button.

Screens:

- **Live (`/`):** one centered column, one card per prompt, newest first, with the same interactive card as a subject page. A prompt still being captured or written up shows a card-shaped skeleton; a failed one keeps a status pill and a Retry.
- **Subject (`/subjects/<slug>`):** a flowing photo grid, newest first, with a Hide rejected filter. A parent's page gathers its own versions and its parts', each card naming its subject. The header says which pages the subject lives on.
- **Prompt (`/turns/<id>`):** when, the summary as the title, the prompt as the subtitle, then What changed, Files and Diff.
- **Compare (`/compare?ids=`):** its own full-screen route, 2-up or 3-up from held versions, with onion skin in 2-up for images and components and live markup from the DOM snapshot where one exists. Entering compare prefetches as soon as two versions are held.
- **Shelved (`/shelved`):** every rejected version across subjects.
- **Setup (`/setup`):** the token and the prompt.
- **Full-screen viewer:** any capture opens at natural size on click, with every card action in a bottom bar.

## Interactions

- **Cards:** a preview per kind (image, text ledger with a word diff, swatch row aligned by token name), version and time, the version's own description, a Picked or Rejected badge, and actions: Pick, Reject, Remove, Hold, Copy revert prompt and Copy code. Captures show at half their pixel width; assets at natural size, enlarged to 160 px when smaller. Code-only versions never render.
- **Quiet buttons:** low weight by default but at least 3:1 contrast, brighter on hover and focus-within, full strength on touch screens, and only color and opacity change. Shortcuts live in tooltips.
- **Keys in the grid:** arrows move with a roving tabindex, P picks, X rejects, ⌫ removes with an undo toast, Space holds, C compares the held set, Esc clears it. Letter keys fire only with focus inside the grid and never in a text field; arrow keys pull focus into the grid when nothing is focused.
- **Keys in compare:** left and right arrows or 1 to 3 move between panes, P picks, X rejects, O toggles onion skin, M toggles live markup, Esc leaves. Picking one pane can reject the rest in one step.
- **Keys in the viewer:** Esc and arrows stay in the viewer; P, X and ⌫ act on the card that opened it.
- **Revert prompt:** "Restore \<subject> to Whim version \<n> (snapshot \<sha>). Its code is below. Change only this part." A copy is announced with `aria-live`.

## States

- **Hook not connected:** Setup shows the steps, each with a copy control, and the third step waits for the first prompt with a dashed card and shimmering text, static under reduced motion.
- **First prompt arrived:** the first snapshot has nothing to compare with, so Live says so and that tracking starts from the next change.
- **Live turn:** capturing, then summarizing, then ready. Cards appear with "Writing description…" and fill in when the summary lands. Subject pages poll while a turn is pending.
- **Localhost unreachable:** the screenshot step fails, but the prompt, summary and diff still land, and the turn carries a note naming the URL.
- **AI failure:** the turn lands without a summary and offers a retry.
- **Upload failure:** the hook keeps the payload in `.whim/queue` and sends it on the next turn; Live shows how many are waiting.
- **Removed:** hidden from every view and kept with `removed_at`. There is no trash view and no sweep yet.
- **Empty views:** an icon in a soft circle above the title.
- **Development previews:** `/api/preview?state=first-run`, `?state=first-landed` and `?state=first-prompt` show the fresh-install, first-prompt and first-result screens without touching data. `/dev/skeletons` shows every loading skeleton.

## Deployment

Whim is single-player and runs locally on port 3200, from `whim-design start` (the Next standalone build, shipped inside the npm package as `app.tgz` and unpacked into `~/.whim/viewer/<version>`) or from `pnpm dev` in a clone. Locally nothing is configured: PGlite, files on disk, and labels through the user's Claude Code login (`claude -p --json-schema`, run from `~/.whim/model` with no settings sources) or through their AI Gateway key if one is set; with neither, the agent's reply is the summary. The same repo deploys to Vercel with Neon and Blob (the README's Deploy Button creates both), so capture keeps running without the laptop open; there labels go through the deployment's own AI Gateway token. A deployed Whim asks for one password (`WHIM_PASSWORD`), kept in a cookie for a month, in front of every page; the ingest route and the hook download stay token-only so the hook keeps working. Setup prints the full token only on localhost, or with `WHIM_SHOW_TOKEN=1`; deployed, it is masked to a prefix. Blob is authenticated by the Vercel OIDC token and `BLOB_STORE_ID`, with no read-write token. Accessibility is audited with `pnpm a11y` (axe through Playwright); every page passes WCAG 2.1 AA.

## Not built

- Search across prompts, summaries, copy and subject names (the ⌘K palette was cut).
- The stack view (G to toggle grid and stack).
- The canvas background control (light, dark, checkerboard, custom; B to cycle). Built, then removed from the toolbar; the component is gone, the idea is kept for a quieter home.
- Subject rename and merge in the interface. Names from the model are editable in the database only.
- A trash view and the 30-day sweep for removed versions.
- An app dark mode.
- Image dimensions for file assets (SVGs in explorations), which still size on load.
- Images inside DOM snapshots still point at the tracked app's origin.
- A per-card toggle for live markup; it is only in Compare.
- An end-to-end install test in a fresh project. Everything so far was tested on Whim tracking itself.

## Out of scope (with more time)

- Element states, responsive widths and dark mode captures.
- Motion: looping clips of animated elements, plus easing curves Whim renders itself for side-by-side comparison.
- Typography tokens as a subject kind.
- An in-app panel that outlines the changed element on the page when a turn lands.
- On-demand preview deployments for rendering old snapshots as running code.
- Two-way restore through Claude Code channels.
- Learning how the user decides from picks and rejects, always visible and editable.
