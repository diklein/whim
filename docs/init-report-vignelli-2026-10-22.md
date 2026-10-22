# Field report: `/whim init` on the Vignelli Background project

Date: 2026-10-22
Project: `~/Dev/Vignelli background` (Next.js 16.2.6, pnpm, p5.js, no git, no Whim tags)
Whim: viewer running at localhost:3200, plugin 0.2.0 from `~/Dev/Whim`
Agent: Claude Code (Fable 5.1), auto mode

This is a first-person account of what an agent had to do to get a real project tracked, written so the gaps between "what init does" and "what init needed to do" are concrete. Every number here was observed in the session; where something is a guess it says so.

## Summary

The documented path is two commands: install the plugin, then `/whim init`. On this project the init itself took about a minute of file writes, but getting to a verified first capture took roughly ten tool-call rounds and touched six separate problems, five of which the current init does not detect:

| # | Problem | Did init catch it? | Cost |
|---|---|---|---|
| 1 | The command ran as the skill, not the hooks-module command, so there was no init logic to run | No | Read four plugin files to reconstruct what init does |
| 2 | The project was not a git repository; the Stop hook snapshots with git | No | One `git init` |
| 3 | Playwright was not installed in the project | No (the capture skips silently and reports in the payload) | One `pnpm add -D` |
| 4 | Port 3000 was serving a different project; this app fell back to 3001 | No | Three "successful" captures that found zero elements, then a port pin |
| 5 | A stale `.next` cache from May made Turbopack panic on one route | No | Two timed-out captures (50 s of waiting), a cache delete, a restart |
| 6 | Nothing was tagged with `data-whim`, so there were no subjects | Init says so in its message | Eight tags across six files |

Everything ended in a verified state: all three configured pages capture, eight slugs, typecheck clean. The sections below go through it in order.

## Timeline

### 1. Invocation landed in the skill, not the command

The turn arrived as `/whim:whim` with `ARGUMENTS: init` and the skill body (the conventions) loaded as the instructions. The hooks module in `hooks/register.ts` registers a `/whim` command whose `command.run` handler contains the real `init` function, but that handler never ran. The skill has no init procedure at all; it is the conventions text plus "Never edit `.whim/`".

So the first thing I did was look for an init procedure. The skill directory contains only `SKILL.md`. I then read the Whim README, `hooks/register.ts`, `hooks/hooks.json`, the three hook scripts, the example `whim.config.json`, and the setup section of `docs/spec.md` to learn exactly what init writes. That is four or five file reads that a user typing `/whim init` should never pay for.

What the plugin's `init` does, for reference:

- Refuses if `whim.config.json` exists.
- Reads `package.json`, takes the port from a `-p`/`--port` in the dev script, else picks 3000 for Next/Nuxt, 4321 for Astro, 5173 for Vite-likes, else 3000 with a "guess" flag.
- Writes `whim.config.json` with one URL, the localhost:3200 endpoint, `tokenEnv`, and a fixed include list: `src/**, app/**, components/**, explorations/**, public/**, copy.json, *.md`.
- Appends `.whim/` to `.gitignore` if not present.
- Prints four lines, including the tagging reminder.

Confirmed bug (the user agreed mid-session): the skill name `whim` inside plugin `whim` yields `/whim:whim`, and the hooks module registers `/whim`. Whichever the user typed, the skill won. Two things named `whim` that do different things is the root of this.

Two candidate causes, not yet separated:

- **Routing.** Claude Code resolved the typed command to the skill before the module-registered command, either because the skill matched first or because `/whim` was expanded to the plugin-qualified `/whim:whim`.
- **The module never loaded.** `hooks/hooks.json` declares `"modules": ["./register.ts"]`. If that module failed to load in this session (a type import, a build that does not support modules, a silent error), there was no `/whim` command at all and the skill was the only match. I had no way to check from inside the turn; the status line would be the tell, since the same module draws `Whim ● tracking`.

How to separate them: in a tracked project, check whether the status line shows a Whim entry. If it does, the module loaded and this is routing; rename the skill and retry `/whim init`. If it does not, the module is not loading and the skill collision is only the visible symptom.

### 2. Reading the project

Fast and uneventful. The project is a Next.js 16 App Router lab with three route shapes: `/` (a 12-card grid), `/controls` (a live panel over a p5 canvas), and `/lab/[mode]/[motion]/[palette]` (full-bleed variant). The palette lives in `lib/sketches/palette.ts`. There was a `.screenshots/` folder of manual PNGs from May, which is exactly what Whim replaces.

Surprising: `grep data-whim` found nothing, and `git rev-parse` said "not a git repository". Init does not check either.

### 3. Prerequisite checks

One command checked four things:

- `node_modules/playwright`: absent.
- `~/Library/Caches/ms-playwright`: had `chromium-1248` from the Whim project itself.
- `curl localhost:3200`: 200. The viewer was up.
- grep of the docs for "git init" or "not a git repo": nothing. The docs assume a repo.

### 4. The writes

In one round, all independent:

- `git init -q && git branch -m main`. No commit; the hook does not need one (it writes to `refs/whim/snapshots` using its own index file).
- `whim.config.json` with three URLs instead of one, and `lib/**` added to the include list because that is where this project's palette and sketches live.
- `.whim/` appended to `.gitignore` under a comment.
- `pnpm add -D playwright@^1.63.0` resolved to 1.64.1 in 1.7 s. `npx playwright install chromium` printed nothing: 1.64.1 wants `chromium-1248`, which was already cached. On a machine without the Whim repo this is a 150 MB download that init does not warn about.
- Eight `data-whim` tags via `perl -0pi` substitutions. `BackgroundCanvas` is reused by the 12 grid cards and by the full-bleed pages, so a bare tag on it would have made the first card's thumbnail the "background" subject. I added an optional `whim` prop and only pass `whim="background"` from the two full-bleed pages.

`tsc --noEmit` passed on the first try.

### 5. The false-positive dev server

I started `pnpm dev` and polled `http://localhost:3000/` until it returned 200. It returned 200 after one second, which was too fast for a cold Turbopack start. The title of that page was "Dave Klein": a different project (pid 16629) owned port 3000. Next had printed "Local: http://localhost:3001" into my log and moved on.

The capture test then ran against the three configured URLs on port 3000 and reported `(no elements)` for all three. No error, no warning. From the hook's point of view this is a healthy page with no tags. If I had not checked the `<title>`, Whim would have recorded every turn with zero screenshots and the status line would have said "captured".

This is the single most likely failure for a user with more than one Next project, and the plugin's own `guessUrl` makes it worse by confidently returning 3000 for every Next app.

Fix applied: dev script changed to `next dev -p 3010`, config URLs updated, the 3001 server killed. `guessUrl` reads `-p` from the dev script, so this is the mechanism init already anticipates; it just does not create it.

### 6. The route that never went idle

On port 3010, `/` captured four elements and `/controls` captured two. The lab route hit Playwright's `page.goto` timeout at 30 s (my test) and again at the hook's real 20 s on a retry, even though `curl` got a 200 from it in 28 ms.

The dev log explained it: repeated Turbopack `FATAL` panics, "Failed to write app endpoint /lab/[mode]/[motion]/[palette]/page, caused by: Next.js package not found", with the Next version reported as `0.0.0` in the bug-report URL. The HTML served, but the HMR version-state calls kept failing and retrying, so `networkidle` never arrived.

Cause, verified by the fix: the `.next` directory was from May 25, and `pnpm add` had just relinked `node_modules`. Deleting `.next` and restarting gave "Ready in 227ms", `GET /` in 2.0 s cold, the lab route in 418 ms, and zero panics. Whether the relink or the five-month-old cache was the trigger I cannot say; the combination was enough.

What this cost: about 50 s of timeouts plus two restarts. What it would cost a user: a `captureError` on every turn saying the page was unreachable, with no hint to look at the dev log.

### 7. Verification and cleanup

Final capture run:

| Page | Slugs captured | Sizes (CSS px at 1280×900) |
|---|---|---|
| `/` | lab-header, variant-grid, variant-card, lab-footer | 1216×102, 1216×684, 303×227, 1216×42 |
| `/controls` | background, controls-panel | 1280×900, 288×532 |
| `/lab/subway/static/red-black` | background, sample-text, back-link | 1280×900, 1280×900, 143×33 |

The p5 canvases rendered inside the `background` captures; `networkidle` plus `document.fonts.ready` was enough wait for a dynamic `import("p5")`. I stopped the dev server I had started. `git status` shows everything untracked, which is fine for the hook.

## What was surprising

1. **The skill intercepted the command.** The skill is conventions for editing UI, not a procedure, and it has no idea what `init` means. The agent had to reverse-engineer init from source.
2. **Capture cannot tell "wrong app" from "no tags".** Zero elements is treated as success.
3. **`guessUrl` returns 3000 for every Next project.** On a machine running two of them, one of the two configs is wrong by construction.
4. **Playwright's skip message is the only hint that screenshots are off**, and it lives in the ingest payload, not in init's output or the status line.
5. **A healthy-looking 200 can still fail capture** because of `networkidle`. HMR retry loops, long-polling, analytics beacons and websockets all defeat it.
6. **Init trusts that a git repository exists.** If it does not, the Stop hook's `execFileSync("git", ...)` throws, which is caught and written to `.whim/last-error.log`. I did not test this path, but reading `whim-stop.mjs` the state file would have been set to `capturing` just before the throw and never updated, so the status line would read "Whim ◌ capturing" indefinitely. Worth reproducing.
7. **The default include list misses `lib/`**, which is where this project keeps its palette. The diff for a palette change would have been dropped from the card.
8. **Init records one URL**; a three-route app needs three. The agent can enumerate `app/**/page.tsx`; init could too.
9. Minor: the sandbox printed `child setpgid: Operation not permitted` while `cat`-ing hook files. Unrelated to Whim, but it appeared in the middle of reading `whim-stop.mjs` and briefly looked like a hook error.

## What went well

- The hook code is small and readable. Reconstructing init from `register.ts` took one read.
- `captureElements` is importable on its own, so a ten-line test script verified the whole screenshot path without a real turn.
- `guessUrl` honoring `-p` in the dev script meant the port fix was a one-line change that init's own logic understands.
- The `whim` prop on `BackgroundCanvas` was a clean way to tag a reused component only where it matters.
- Chromium was already cached, so Playwright setup was free.
- `tsc` passed first time; `perl -0pi` substitutions on JSX were reliable.

## What went wrong

- Three captures ran against the wrong application and reported success.
- Two captures timed out on a route that curl said was fine.
- The agent reached for git, Playwright, a port pin and a cache purge, none of which the documented two-command setup mentions.

## Slow versus fast

| Step | Speed | Note |
|---|---|---|
| Reading plugin source to learn init | Slow (several reads) | Should be zero |
| Reading the project | Fast, one round | |
| Prerequisite checks | Fast, one round | Could be init's job |
| Writing config, gitignore, tags | Fast, one round | |
| `pnpm add -D playwright` | 1.7 s | Would be minutes with a browser download |
| Typecheck | Seconds | |
| Dev server start | 227 ms ready, 2.0 s first page | |
| Wrong-port captures | Fast and useless | |
| Lab route timeouts | 30 s + 20 s | Pure waiting |
| Cache purge and restart | Seconds | |
| Final capture of three pages | Seconds | Includes p5 canvases |

## Recommendations, in the order I would do them

1. **Make `/whim init` unambiguous.** Either rename the skill (e.g. `whim-conventions`) so `/whim` can only mean the command, or give the skill an explicit `init` section that says "run the plugin command; if you are reading this instead, here is the exact procedure". The procedure below is what the skill would need to say.
2. **Have init verify the URL before writing it.** Fetch the guessed URL. If nothing answers, say "start the dev server and rerun" or write the config with a note. If something answers, compare its `<title>` or a known marker against the project (the `name` in `package.json`, or the presence of `data-whim`) and warn on mismatch. On a mismatch, offer to pin a free port into the dev script, which `guessUrl` already knows how to read back.
3. **Treat zero tagged elements as a warning, not success.** In the hook: if a URL loads and has no `[data-whim]`, record a `captureError` like "no data-whim elements on http://…". In status: show it. In init: scan the source for `data-whim` and say how many were found.
4. **Check for a git repository.** If there is none, offer `git init` (it is reversible and the hook needs it). If the user declines, say that capture will not work. Separately, make the Stop hook reset `state.json` to `idle` or `error` in its catch block so the status line cannot stick on "capturing".
5. **Check for Playwright in init and offer to install it.** Detect the package manager from the lockfile and run the right add command plus `playwright install chromium`, warning about the download size. Today the skip message says `npm i -D playwright`, which is wrong for a pnpm project even though it adds "or the pnpm/yarn equivalent".
6. **Harden page loading in `captureElements`.** Options: warm each URL with a plain fetch before Playwright (a cold Turbopack compile can exceed 20 s on bigger apps); fall back from `networkidle` to `load` plus a short settle when the idle wait times out; surface the dev server's own log line when a page times out. Pointing the user at "the page never went network-idle, check your dev server log" would have saved most of the 50 s here.
7. **Derive `urls` from the routes.** For App Router, list `app/**/page.tsx`, turn static ones into URLs, and for dynamic segments either skip with a note or use `generateStaticParams` output if it is cheap to import. Even just listing the static routes beats one URL.
8. **Derive `include` from the project**, or add `lib/**` to the defaults. Anything that holds palettes, tokens or sketch code should be in the diff.
9. **Say something about stale caches.** A one-line note in the README ("if a page times out under capture, delete `.next` and restart") would have turned a mystery into a known step.

## The procedure, as the skill could state it

For an agent that finds itself doing init by hand:

1. Refuse if `whim.config.json` exists; point at `/whim status`.
2. Ensure a git repository (`git init` if needed; no commit required).
3. Ensure `.whim/` is in `.gitignore`.
4. Ensure Playwright is a dev dependency and Chromium is installed, using the project's package manager.
5. Pick the dev URL: the `-p`/`--port` in the dev script, else the framework default. If the port is in use by something that is not this project, pin a free port into the dev script.
6. Write `whim.config.json` with one URL per route worth watching, the viewer endpoint, `tokenEnv`, and include globs that cover wherever this project keeps UI, copy, palettes and assets.
7. Tag the meaningful UI roots with `data-whim`. For a component reused in many places, add a slug prop and set it only where the instance is the subject.
8. Start the dev server, run `captureElements` on each URL, and confirm every expected slug appears with a sane size. Zero elements means the wrong page or no tags.
9. Typecheck.
10. Stop anything you started and report what changed.

## Files changed in the tracked project

- `whim.config.json` (new)
- `.gitignore` (`.whim/` appended)
- `package.json` (`dev` script pinned to port 3010; `playwright` added to devDependencies), `pnpm-lock.yaml`
- `app/page.tsx` (`lab-header`, `variant-grid`, `lab-footer`)
- `app/controls/page.tsx` (`controls-panel`; passes `whim="background"`)
- `app/lab/[mode]/[motion]/[palette]/page.tsx` (`back-link`; passes `whim="background"`)
- `components/VariantCard.tsx` (`variant-card`)
- `components/SampleTextOverlay.tsx` (`sample-text`)
- `components/BackgroundCanvas.tsx` (new optional `whim` prop rendered as `data-whim`)
- `.git/` (new, no commits), `.next/` (deleted and regenerated)
