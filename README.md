# Whim

Whim tracks how a project's design evolves, turn by turn, so going back is a click, not a guess.

**Live demo:** [whim.diklein.com](https://whim.diklein.com)

Two commands and nothing to configure. In a terminal:

```
npm i -g whim-design && whim-design start
claude plugin marketplace add diklein/whim && claude plugin install whim@whim
```

Then open Claude Code in a project and run `/whim init`. The viewer is at http://localhost:3200. Each Claude Code turn in a tracked project becomes one snapshot: the prompt, what changed, a screenshot of every `data-whim` element, and a one-line summary. Whim shows that history by subject (the sidebar, the logo, a headline, a palette) so you can pick, reject, compare, and copy a prompt that restores any version.

## How it runs

Whim is two things: a **viewer**, a Next.js app on your machine, and a **Claude Code plugin** that captures. Nobody pays for anything and nothing of yours goes through anyone else's account.

- **Storage is local.** With no environment variables set, the viewer keeps its database in `~/.whim/db` (PGlite, Postgres in WASM) and screenshots, snapshots and fonts in `~/.whim/files`. Set `DATABASE_URL` (Neon) and a Blob store (`BLOB_READ_WRITE_TOKEN`, or `BLOB_STORE_ID` on Vercel) to use hosted storage instead; `.env.example` lists every switch.
- **Labels use your own credentials.** Summaries and subject names come from, in order: your Vercel AI Gateway if `AI_GATEWAY_API_KEY` is set (or the deployment's own token on Vercel); otherwise your Claude Code login through `claude -p`, which needs no key; otherwise no model, and the agent's last reply becomes the summary while `data-whim` tags become the subjects. Capture never waits on a model.
- **The plugin** adds `/whim init | status | pause | resume | dry-run | untrack`. It pins a line under the prompt only while something is happening or wrong (Capturing, n queued, Capture failed, Viewer down, Installing browser). For the quiet state, add Whim to your own status line: `plugin/statusline/whim-status.sh <dir>` prints `whim ● 2m ago`, `whim ⏸ paused`, `whim ◐ capturing` or `whim ↑ 2 queued` from the hook's files, in a millisecond, and nothing in an untracked folder. One line in your `statusLine` command: `whim=$(bash ~/.claude/plugins/cache/whim/whim/<version>/statusline/whim-status.sh "$cwd")`. `init` writes `whim.config.json` (the pages to screenshot, the viewer's ingest URL), gitignores `.whim/`, and finishes in a second. The browser for screenshots (Playwright and Chromium, about 150 MB) installs once into `~/.whim/browser` in the background when a session starts; nothing is added to your project. Once the viewer has run once on the machine, the plugin finds it and starts it for you.
- **What leaves your machine** (to your own viewer): the prompt, the agent's last reply, the diff and changed files under `include`, and screenshots. Env files, keys and certificates never go; strings that look like credentials are replaced with `[redacted]`; paths in `.whimignore` (one glob per line) are left out. `/whim dry-run` prints exactly what the next capture would send.
- **Pause** from Claude Code (`/whim pause`) or from the viewer's project tile; resuming records a silent baseline so changes made while paused are not recorded.
- **Setup in the viewer is a status page** on localhost: viewer, plugin, labels, browser, tracked projects, each with the one command that fixes it.

One viewer tracks any number of projects; the project tile switches between them.

### Run from source instead

`pnpm install && pnpm dev` in this repo does the same as `whim-design start`, on port 3200, with the same `~/.whim` data. `pnpm package` builds the npm package into `dist/whim-design`.

### Deploy it (optional)

To keep Whim running without your laptop, deploy this repo to Vercel with a Neon database and a Blob store. The Deploy Button below creates both:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdiklein%2Fwhim&env=WHIM_TOKEN,WHIM_PASSWORD&envDescription=WHIM_TOKEN%20is%20the%20bearer%20the%20capture%20hook%20sends%3B%20WHIM_PASSWORD%20gates%20the%20pages.%20Any%20long%20random%20strings.&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%2C%7B%22type%22%3A%22blob%22%7D%5D)

Set `WHIM_TOKEN` (the hook sends it as a bearer) and `WHIM_PASSWORD` (every page asks for it once). Then in each project, point `endpoint` in `whim.config.json` at `https://<your-deployment>/api/ingest` and put the same `WHIM_TOKEN` in the project's `.env.local`; the deployed Setup page walks through it. Labels on Vercel go through the deployment's own AI Gateway token. Schema: `pnpm db:push` against the Neon URL. Upgrading a deployment from before projects: run `node --env-file=.env.local scripts/db-migrate-projects.mjs` once, then `pnpm db:push`.

Two things to know: if two dev servers fight over one port, pin one in the dev script (`next dev -p 3010`), since init reads that port; and if a page times out under capture while `curl` says it is fine, delete `.next` and restart the dev server.

`docs/spec.md` says what Whim is, `docs/decisions.md` says why, and `TASKS.md` is the build order.

## Layout

```
src/app            routes (App Router)
src/app/api/ingest hook endpoint, bearer token
src/components     UI; src/components/ui is shadcn output
src/db             schema, client (Neon or PGlite), seed
src/lib            pure helpers; store.ts (Blob or disk), model.ts (gateway, claude -p, none)
drizzle/           generated migrations, applied by a local viewer on first open
plugin/            the Claude Code plugin: hook/ (capture scripts), hooks/ (hooks.json and the status-line module), skills/
bin/, scripts/package.mjs   the whim-design npm package
explorations/      this repo's own explorations (Whim tracks its own build)
docs/              spec, decisions
```
