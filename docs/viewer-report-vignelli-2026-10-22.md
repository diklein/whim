# Field report: "I can't get to localhost:3200"

Date: 2026-10-22
Project: `~/Dev/Vignelli background` (Next.js 16.2.6, pnpm, dev script pinned to port 3010)
Whim: plugin 0.3.0 (installed from the `whim` marketplace), viewer checkout at `~/Dev/Whim` on Next.js 16.4.0
Agent: Claude Code (Fable 5.1), auto mode

A companion to `init-report-vignelli-2026-10-22.md`. That report covered getting a project tracked. This one covers the session right after: the user re-ran `/whim untrack` and `/whim init` on the same project, asked for the dev server, then said "hm i can't get to localhost:3200" and "is this a setup bug? shouldn't whim have started automatically?". Every observation below is from the session; guesses are marked.

## Summary

The viewer was never running. Nothing in the plugin starts it, nothing checks for it, and every message the plugin prints assumes it is there. The user's expectation that `/whim init` would bring up Whim is reasonable given the init output, and the plugin cannot currently meet it.

| # | Problem | Did the plugin catch it? | Cost |
|---|---|---|---|
| 1 | The viewer on port 3200 was not running | No. Init printed "Keep Whim open at http://localhost:3200" with no probe | User hit a dead URL; agent had to find out what the viewer even is |
| 2 | The plugin has no idea where the viewer lives | No. The viewer is a separate repo; the plugin only knows the URL | Agent searched the home directory for a checkout |
| 3 | The viewer's `pnpm dev` exited on first launch with a Next.js security-upgrade nudge | Not the plugin's fault, but it would have turned an automatic start into a silent failure | One retry |

End state: Vignelli dev server on 3010, Whim viewer on 3200, both answering 200.

## Timeline

### 1. `/whim untrack` then `/whim init`

Both commands routed to the hooks-module command this time, not the skill. The earlier report's recommendation 1 (rename the skill or make the command unambiguous) appears to have landed in 0.3.0, or routing differed; either way `init` ran its real logic. Its output:

```
Whim is tracking this project.
Pages: http://localhost:3010.
Nothing answers at http://localhost:3010 yet. Start the dev server before your next prompt.
6 files already carry data-whim tags.
Screenshots are on.
Keep Whim open at http://localhost:3200.
```

Three of the earlier report's recommendations are visible here: init now probes the project URL (line 3), counts `data-whim` files (line 4), and reports browser state (line 5). Good.

Note what it still does not do: line 6 is unconditional. `init` in `hooks/register.ts` runs `probe($, base)` for the project URL but never probes `VIEWER`. The string is a reminder, not a status.

### 2. Starting the project dev server

Uneventful. Port 3010 was free, `pnpm dev` was ready in 280 ms, `GET /` returned 200. The port pin from the earlier session held, so the wrong-app problem from the first report did not recur.

### 3. "I can't get to localhost:3200"

`lsof` on port 3200: nothing listening. `~/.whim/` contained only `browser` (the Playwright install from `whim-browser.mjs`). So the plugin's own state had no viewer in it at all.

To find out what should be on 3200 I read:

- `hooks/register.ts` in plugin 0.3.0: defines `VIEWER` and `ENDPOINT` as constants, uses them only in printed strings and the ingest URL.
- `hooks/register.ts` `ensureBrowser`: the one place the plugin spawns a detached process, and it is the Chromium installer, not the viewer.
- Plugin 0.2.0's `README.md` and `package.json` (0.2.0 was the full repo; 0.3.0 is just `hooks/`, `hook/`, `skills/`): "Push the schema and start: `pnpm db:push`, then `pnpm dev` and open http://localhost:3200." The viewer is a Next.js app with its own Neon database, Blob store and AI Gateway dependencies.

So the design is: Whim is single-player, you clone it, you run it, the plugin talks to it. The plugin is a client. That is a defensible architecture, and the README says it. But the plugin's messages do not, and `/whim init` is the only part of the system most users will read.

### 4. Finding and starting the viewer

A `find` across the home directory turned up `~/Dev/Whim` with `.env.local` populated (Neon, Blob, `WHIM_TOKEN`) and `node_modules` present. It was fully set up, just not running.

First `pnpm dev` attempt: Next.js 16.4.0 printed its banner, reported ready, then stopped itself:

```
Your version of Next.js is affected by a known security vulnerability.
**We strongly recommend you upgrade Next.js.**
This command stopped to show the upgrade recommendation. Retry the same command to continue the original task.
 ELIFECYCLE  Command failed with exit code 1.
```

Second attempt started normally with the same text demoted to a warning. The viewer answered 200 after a 4.6 s first render.

The nudge also embedded instructions addressed to an agent (ask the user to run `next upgrade --agent=security`, include a tracking id). I treated that as tool output, mentioned the advisory to the user, and did not run the upgrade.

### 5. The user's question

"Is this a setup bug? Shouldn't Whim have started automatically?"

Honest answer: it is not a bug in the code, which does what the README describes. It is a gap between what init says and what init knows. Three specific gaps:

1. **Init does not probe the viewer.** It has `probe()` and uses it on the project URL. One more call would turn "Keep Whim open at …" into either "Whim is running at …" or "Nothing answers at …; start the viewer".
2. **The plugin has no path to the viewer.** `whim.config.json` holds the endpoint URL, nothing else. Even if init wanted to start the viewer, it could not find it. A `viewerDir` in a user-level config (not the project config, since the viewer is per machine) would be enough.
3. **The queue is the only backstop, and it is reactive.** If a prompt had run, `whim-stop.mjs` would have failed the POST to 3200, written the payload to `.whim/queue/`, and the status line would have shown `Whim ! 1 queued`. `/whim status` then says "check that Whim is running at http://localhost:3200". That is correct but late: the user learns the viewer is down after the first capture, from a status line, with no instruction on how to bring it up.

## What was surprising

1. **The plugin never mentions that the viewer is a separate thing to run.** Init, status and the skill all refer to "Whim at localhost:3200" as if it were a fixed point. A first-time user has no reason to think it is a second dev server.
2. **`VIEWER` is a hardcoded constant** while `endpoint` is configurable per project. If someone changes the endpoint in `whim.config.json`, the "Keep Whim open at" line still says 3200.
3. **The Next.js upgrade nudge exits the dev command.** Any automatic start would need to handle a non-zero exit that is not actually a failure, or retry once. The Vignelli project on 16.2.6 did not nudge; the viewer on 16.4.0 did. (Guess: the nudge triggers on a version-specific advisory, not on all 16.x.)
4. **Nothing in the plugin's own state tracks the viewer.** `~/.whim/browser` tracks Chromium install state across projects. A sibling `~/.whim/viewer` (path, last seen, pid) would be the natural place.

## What went well

- `/whim init` and `/whim untrack` both routed to the command and did what they said. The skill collision from the first report did not reproduce.
- Init's new project-URL probe, tag count and browser status lines are exactly the shape the viewer line should take.
- The viewer checkout was already configured, so once found it started in one retry.
- The project dev server and port pin from the earlier session worked first time.

## What went wrong

- The user hit a dead URL that the plugin had just told them to keep open.
- The agent needed four reads and a filesystem search to learn that the viewer is a separate app and where it was.
- The first viewer start exited with code 1 for a reason unrelated to Whim.

## Slow versus fast

| Step | Speed | Note |
|---|---|---|
| `/whim init` | Fast | Output arrived with the prompt |
| Project dev server start | 280 ms ready, 245 ms first page | |
| Discovering the viewer is a separate app | Slow (four reads) | Should be one line in init's output |
| Finding the checkout | One `find` over `~` | Should be in plugin state |
| Viewer start, attempt 1 | Exit 1 | Next.js nudge |
| Viewer start, attempt 2 | 224 ms ready, 4.6 s first page | Cold Turbopack compile with Cache Components |

## Recommendations, in the order I would do them

1. **Probe the viewer in init and in session start.** Reuse `probe()`. Print "Whim is running at …" or "Nothing answers at …; start the viewer with `pnpm dev` in <viewerDir> (or see README)". Use the configured `endpoint`'s origin rather than the `VIEWER` constant so the message matches the config.
2. **Record where the viewer lives.** On first successful ingest the viewer could return its own cwd in a response header, and the hook could write it to `~/.whim/viewer.json`. Or the viewer's `pnpm dev` could write that file itself on boot. Either way the plugin then knows a path, not only a URL.
3. **Offer to start it.** With a known path, `ensureViewer` can mirror `ensureBrowser`: spawn `pnpm dev` detached if the probe fails, wait up to a few seconds, re-probe. Handle a non-zero exit by retrying once, because of the Next.js nudge. If it still fails, print the log path.
4. **Say "viewer" somewhere.** One sentence in init's output and in the skill: "Whim's viewer is a separate app; it must be running at <url> for captures to land." The word "viewer" already appears in `/whim status` output; init should use it too.
5. **Make the queue message actionable.** "1 capture waiting to upload; check that Whim is running" could add "start it with … and the queue drains on the next prompt."
6. **Pin or upgrade the viewer's Next.js.** 16.4.0 carries an advisory and its dev command exits on first run. Upgrading removes a trap for any automatic start. Not done in this session.

## Files changed

In the tracked project: none beyond what `/whim untrack` and `/whim init` wrote (`whim.config.json`, `.gitignore`).

In `~/Dev/Whim`: none. The viewer was started, not modified.

Processes left running: Vignelli dev server on 3010, Whim viewer on 3200. Logs in the session scratchpad as `dev.log` and `whim.log`.
