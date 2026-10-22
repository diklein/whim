// Whim's hooks module: the status line entry and the /whim command. Capture itself stays in the command hooks
// (hook/whim-prompt.mjs, hook/whim-stop.mjs); this module reads what they leave in .whim/ and writes the config.
//
// /whim init is built to finish in under a second: it writes files and runs checks that answer at once (git,
// routes, tags, whether the dev server answers). Anything slow, which is only the browser download, happens in
// the background from the SessionStart hook, and capture reports what is missing until then.
import type { Register } from 'claude-code'

const CONFIG = 'whim.config.json'
const ENDPOINT = 'http://localhost:3200/api/ingest'
const POLL_MS = 3000
const VIEWER_PROBE_EVERY = 10 // ticks: the viewer is probed every 30 s, files every 3 s
const MAX_URLS = 8

type State = { status?: string; at?: string; queued?: number; turnId?: string; elements?: number; note?: string; error?: string }
type Config = { urls?: string[]; url?: string; endpoint?: string; tokenEnv?: string; include?: string[] }
type Browser = { status?: 'ready' | 'installing' | 'failed'; at?: string; error?: string }
type Entry = { name: string; kind: 'file' | 'dir' | 'other' }
type Viewer = { dir?: string; url?: string; pid?: number; at?: string; command?: string }
type ViewerCheck = { up: boolean; origin: string; started: boolean; dir?: string; command?: string }

/** The last viewer probe, for the status line. */
let viewerUp: boolean | undefined
let viewerStarting = false

const readJson = async <T,>($: any, path: string): Promise<T | null> => {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return null
  }
}

const home = async ($: any): Promise<string> => (await $.env.get('HOME')) ?? ''

const flagged = async ($: any, path: string) => {
  if (!(await $.fs.exists(path))) return false
  const text = String(await $.fs.read(path)).trim()
  return text !== 'false' && text !== '0'
}

const isPaused = async ($: any, cwd: string) => {
  const h = await home($)
  return (await flagged($, `${cwd}/.whim/paused`)) || (h ? await flagged($, `${h}/.whim/paused`) : false)
}

const browser = async ($: any): Promise<Browser | null> => readJson<Browser>($, `${await home($)}/.whim/browser/status.json`)

/** Where a local viewer last booted from (it writes ~/.whim/viewer.json on start). */
const viewer = async ($: any): Promise<Viewer | null> => readJson<Viewer>($, `${await home($)}/.whim/viewer.json`)

const viewerOrigin = (config: Config | null): string => {
  try {
    return new URL(config?.endpoint ?? ENDPOINT).origin
  } catch {
    return new URL(ENDPOINT).origin
  }
}

const devCommand = async ($: any, dir: string): Promise<string> => {
  if (await $.fs.exists(`${dir}/pnpm-lock.yaml`)) return 'pnpm dev'
  if (await $.fs.exists(`${dir}/yarn.lock`)) return 'yarn dev'
  if (await $.fs.exists(`${dir}/bun.lock`)) return 'bun dev'
  return 'npm run dev'
}

/**
 * Is the viewer answering? When it is not and a checkout is known, start it there, detached, and wait a few
 * seconds for it to answer. The dev command is run twice because Next.js stops once to print a security
 * advisory and asks to be retried.
 */
const ensureViewer = async ($: any, config: Config | null, { start = true } = {}): Promise<ViewerCheck> => {
  const origin = viewerOrigin(config)
  const v = await viewer($)
  const dir = v?.dir && (await $.fs.exists(`${v.dir}/package.json`)) ? v.dir : undefined
  // A packaged viewer (whim-design) says how to start it; a checkout is started with its dev script.
  const command = dir ? (v?.command ?? (await devCommand($, dir))) : (await hasWhimDesign($)) ? 'whim-design start' : undefined
  if ((await probe($, origin)).up) {
    viewerUp = true
    return { up: true, origin, started: false, dir, command }
  }
  viewerUp = false
  if (!start || !command || viewerStarting) return { up: false, origin, started: false, dir, command }
  viewerStarting = true
  try {
    const log = `${await home($)}/.whim/viewer.log`
    const cd = dir ? `cd "${dir}" && ` : ''
    await $.process.run(['sh', '-c', `${cd}nohup sh -c '${command} || ${command}' > "${log}" 2>&1 &`], { timeoutMs: 5_000 })
    for (let i = 0; i < 12; i++) {
      await $.clock.sleep(1_000)
      if ((await probe($, origin)).up) {
        viewerUp = true
        return { up: true, origin, started: true, dir, command }
      }
    }
    return { up: false, origin, started: true, dir, command }
  } catch {
    return { up: false, origin, started: false, dir, command }
  } finally {
    viewerStarting = false
  }
}

/** Whether the packaged viewer is installed globally (npm i -g whim-design). */
const hasWhimDesign = async ($: any): Promise<boolean> => {
  try {
    return (await $.process.run(['sh', '-c', 'command -v whim-design'], { timeoutMs: 3_000 })).exitCode === 0
  } catch {
    return false
  }
}

const viewerLine = (c: ViewerCheck): string => {
  if (c.up && c.started) return `Started Whim's viewer at ${c.origin}${c.dir ? ` (from ${c.dir})` : ''}.`
  if (c.up) return `Whim's viewer is running at ${c.origin}.`
  if (c.started) return `Started Whim's viewer${c.dir ? ` from ${c.dir}` : ''}, but nothing answers at ${c.origin} yet. Log: ~/.whim/viewer.log.`
  if (c.command) return `Nothing answers at ${c.origin}. Whim's viewer is a separate app; start it with \`${c.command}\`${c.dir ? ` in ${c.dir}` : ''}. Captures wait in a queue until it is up.`
  return `Nothing answers at ${c.origin}. Whim's viewer is a separate app: \`npm i -g whim-design && whim-design start\`, or clone github.com/diklein/whim and run \`pnpm dev\` there. Once it has run once, Whim starts it for you. Captures wait in a queue until it is up.`
}

const ago = (iso: string | undefined) => {
  if (!iso) return ''
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}

/**
 * The pinned line under the prompt, or undefined for nothing. Claude Code draws it with a warning glyph and the
 * plugin's name, so it is only pinned while something is happening or wrong: capturing, a failed capture, uploads
 * waiting, the viewer down or starting, the browser installing. The quiet states (tracking, paused, last capture)
 * belong in the user's own status line; plugin/statusline/whim-status.sh prints them from the same files.
 */
const statusText = async ($: any, cwd: string): Promise<string | undefined> => {
  if (!(await $.fs.exists(`${cwd}/${CONFIG}`))) return undefined
  if (await isPaused($, cwd)) return undefined
  const state = await readJson<State>($, `${cwd}/.whim/state.json`)
  if (state?.status === 'capturing') return 'Capturing'
  if (state?.status === 'error') return 'Capture failed'
  if (state?.queued) return `${state.queued} queued`
  if (viewerStarting) return 'Starting viewer'
  if (viewerUp === false) return 'Viewer down'
  if ((await browser($))?.status === 'installing') return 'Installing browser'
  return undefined
}

let tick = 0
const refresh = async ($: any) => {
  try {
    const cwd = await $.session.cwd()
    if (tick++ % VIEWER_PROBE_EVERY === 0 && (await $.fs.exists(`${cwd}/${CONFIG}`)) && !viewerStarting) {
      viewerUp = (await probe($, viewerOrigin(await readJson<Config>($, `${cwd}/${CONFIG}`)))).up
    }
    $.ui.status(await statusText($, cwd))
  } catch {
    $.ui.status(undefined)
  }
}

/** The dev server a project most likely runs: the port in its dev script, else the framework's default. */
const guessPort = (pkg: any): { port: number; sure: boolean } => {
  const dev = String(pkg?.scripts?.dev ?? '')
  const port = dev.match(/(?:-p|--port)[ =](\d{2,5})/)?.[1]
  if (port) return { port: Number(port), sure: true }
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) }
  if (deps.next || deps.nuxt) return { port: 3000, sure: true }
  if (deps.astro) return { port: 4321, sure: true }
  if (deps.vite || deps['@sveltejs/kit'] || deps['@remix-run/dev'] || deps['react-router']) return { port: 5173, sure: true }
  return { port: 3000, sure: false }
}

/** Static routes of an App Router or Pages Router project, "/" first, dynamic segments skipped. */
const findRoutes = async ($: any, cwd: string): Promise<string[]> => {
  const routes = new Set<string>()
  const walk = async (dir: string, segs: string[], depth: number) => {
    if (depth > 6 || routes.size >= MAX_URLS * 2) return
    let entries: Entry[] = []
    try {
      entries = await $.fs.list(dir)
    } catch {
      return
    }
    for (const e of entries) {
      if (e.kind === 'dir') {
        if (e.name.startsWith('[') || e.name.startsWith('@') || e.name.startsWith('_') || e.name === 'api') continue
        const next = e.name.startsWith('(') ? segs : [...segs, e.name]
        await walk(`${dir}/${e.name}`, next, depth + 1)
      } else if (/^page\.(tsx|jsx|ts|js|mdx)$/.test(e.name)) {
        routes.add('/' + segs.join('/'))
      }
    }
  }
  for (const app of ['app', 'src/app']) if (await $.fs.exists(`${cwd}/${app}`)) await walk(`${cwd}/${app}`, [], 0)
  if (!routes.size) {
    const walkPages = async (dir: string, segs: string[]) => {
      let entries: Entry[] = []
      try {
        entries = await $.fs.list(dir)
      } catch {
        return
      }
      for (const e of entries) {
        if (e.kind === 'dir') {
          if (e.name === 'api' || e.name.startsWith('[')) continue
          await walkPages(`${dir}/${e.name}`, [...segs, e.name])
        } else {
          const stem = e.name.match(/^(.+)\.(tsx|jsx|ts|js|mdx)$/)?.[1]
          if (!stem || stem.startsWith('_') || stem.startsWith('[')) continue
          routes.add('/' + [...segs, ...(stem === 'index' ? [] : [stem])].join('/'))
        }
      }
    }
    for (const pages of ['pages', 'src/pages']) if (await $.fs.exists(`${cwd}/${pages}`)) await walkPages(`${cwd}/${pages}`, [])
  }
  const list = [...routes].map(r => r.replace(/\/+/g, '/')).sort((a, b) => a.length - b.length || a.localeCompare(b))
  return (list.includes('/') ? list : ['/', ...list]).slice(0, MAX_URLS)
}

/** Folders worth diffing, from what the project has. */
const findInclude = async ($: any, cwd: string): Promise<string[]> => {
  const dirs = ['src', 'app', 'pages', 'components', 'lib', 'styles', 'public', 'explorations']
  const found: string[] = []
  for (const d of dirs) if (await $.fs.exists(`${cwd}/${d}`)) found.push(`${d}/**`)
  if (!found.includes('explorations/**')) found.push('explorations/**')
  return [...found, 'copy.json', '*.md']
}

/** Files carrying data-whim, by a grep that returns at once. */
const countTaggedFiles = async ($: any, cwd: string): Promise<number> => {
  try {
    const { exitCode, stdout } = await $.process.run(
      ['grep', '-rIl', '--exclude-dir=node_modules', '--exclude-dir=.next', '--exclude-dir=.git', '--exclude-dir=dist', 'data-whim', '.'],
      { cwd, timeoutMs: 5_000 },
    )
    return exitCode === 0 ? String(stdout).split('\n').filter(Boolean).length : 0
  } catch {
    return 0
  }
}

/** Whether something answers at the URL now, and its title, with a two-second cap. */
const probe = async ($: any, url: string): Promise<{ up: boolean; title: string }> => {
  try {
    const { exitCode, stdout } = await $.process.run(['curl', '-sL', '-m', '2', '-r', '0-65535', url], { timeoutMs: 4_000 })
    if (exitCode !== 0) return { up: false, title: '' }
    const title = String(stdout).match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? ''
    return { up: true, title }
  } catch {
    return { up: false, title: '' }
  }
}

/** Starts the browser installer detached when it has not finished; the hook on SessionStart does the same. */
const ensureBrowser = async ($: any, cwd: string): Promise<Browser | null> => {
  const b = await browser($)
  if (b?.status === 'ready') return b
  if (b?.status === 'installing' && Date.now() - Date.parse(b.at ?? '') < 15 * 60_000) return b
  try {
    await $.process.run(['sh', '-c', `nohup node "${$.plugin.root}/hook/whim-browser.mjs" >/dev/null 2>&1 &`], { cwd, timeoutMs: 5_000 })
  } catch {}
  return { status: 'installing', at: new Date().toISOString() }
}

const init = async ($: any, cwd: string): Promise<string> => {
  if (await $.fs.exists(`${cwd}/${CONFIG}`)) return `Whim already tracks this project (${CONFIG} exists). /whim status shows the state.`
  const pkg = await readJson<any>($, `${cwd}/package.json`)
  const { port, sure } = guessPort(pkg)
  const base = `http://localhost:${port}`
  const routes = await findRoutes($, cwd)
  const urls = routes.map(r => base + (r === '/' ? '' : r))
  const config: Config = { urls, endpoint: ENDPOINT, tokenEnv: 'WHIM_TOKEN', include: await findInclude($, cwd) }
  await $.fs.write(`${cwd}/${CONFIG}`, JSON.stringify(config, null, 2) + '\n')

  // Capture snapshots with git, into a ref of its own; a project without a repository gets one, with no commit.
  let gitLine = ''
  if (!(await $.fs.exists(`${cwd}/.git`))) {
    const { exitCode } = await $.process.run(['git', 'init', '-q'], { cwd, timeoutMs: 10_000 })
    gitLine = exitCode === 0 ? 'Ran git init (Whim snapshots with git; no commit was made).' : 'This folder is not a git repository and git init failed; capture needs one.'
  }
  let ignore = ''
  try {
    ignore = String(await $.fs.read(`${cwd}/.gitignore`))
  } catch {}
  if (!/^\.whim\/?$/m.test(ignore)) await $.fs.write(`${cwd}/.gitignore`, ignore.replace(/\n?$/, '\n') + '.whim/\n')

  const [tagged, live, b, v] = await Promise.all([countTaggedFiles($, cwd), probe($, base), ensureBrowser($, cwd), ensureViewer($, config)])
  const name = String(pkg?.name ?? '')
  const pageList = routes.length > 1 ? `${base} and ${routes.length - 1} more route${routes.length > 2 ? 's' : ''}` : base
  const devLine = !live.up
    ? `Nothing answers at ${base} yet${sure ? '' : ' (a guess; edit urls in whim.config.json if the dev server runs elsewhere)'}. Start the dev server before your next prompt.`
    : live.title && name && !live.title.toLowerCase().includes(name.toLowerCase().split(/[-_ ]/)[0] ?? '')
      ? `${base} answers with the title "${live.title}". If that is another app, pin a port in this project's dev script (for example "next dev -p 3010") and update urls in whim.config.json.`
      : `${base} answers${live.title ? ` ("${live.title}")` : ''}.`
  const tagLine = tagged ? `${tagged} file${tagged === 1 ? '' : 's'} already carry data-whim tags.` : 'No data-whim tags yet; Claude adds them as you iterate on UI, and each tagged element becomes a subject.'
  const browserLine =
    b?.status === 'ready'
      ? 'Screenshots are on.'
      : b?.status === 'failed'
        ? `The browser install failed (${b.error ?? 'unknown error'}); run node "${$.plugin.root}/hook/whim-browser.mjs" to retry. Until then Whim records prompts, diffs and summaries.`
        : 'The browser is installing in the background (one time, about 150 MB). Until it lands Whim records prompts, diffs and summaries without screenshots.'
  return [`Whim is tracking this project.`, `Pages: ${pageList}.`, devLine, tagLine, browserLine, gitLine, viewerLine(v)].filter(Boolean).join('\n')
}

/**
 * Undo init for this project: the config, the .whim/ folder, the snapshot ref and the gitignore line. Tags in the
 * code and the history already in the viewer stay; /whim init puts tracking back. Only Whim's own files are touched.
 */
const untrack = async ($: any, cwd: string): Promise<string> => {
  if (!(await $.fs.exists(`${cwd}/${CONFIG}`)) && !(await $.fs.exists(`${cwd}/.whim`))) return 'Whim is not tracking this project; nothing to remove.'
  const removed: string[] = []
  const { exitCode } = await $.process.run(['rm', '-rf', '--', `${cwd}/${CONFIG}`, `${cwd}/.whim`], { cwd, timeoutMs: 10_000 })
  if (exitCode === 0) removed.push(CONFIG, '.whim/')
  const ref = await $.process.run(['git', 'update-ref', '-d', 'refs/whim/snapshots'], { cwd, timeoutMs: 10_000 })
  if (ref.exitCode === 0) removed.push('refs/whim/snapshots')
  try {
    const ignore = String(await $.fs.read(`${cwd}/.gitignore`))
    const next = ignore.replace(/^\.whim\/?\n?/m, '')
    if (next !== ignore) {
      await $.fs.write(`${cwd}/.gitignore`, next)
      removed.push('the .whim/ line in .gitignore')
    }
  } catch {}
  return [
    `Whim no longer tracks this project. Removed ${removed.join(', ')}.`,
    'data-whim tags in the code and the history already in the viewer are untouched. /whim init starts tracking again.',
    'To remove Whim entirely: claude plugin uninstall whim@whim, and rm -rf ~/.whim/browser for the shared browser.',
  ].join('\n')
}

const status = async ($: any, cwd: string): Promise<string> => {
  const config = await readJson<Config>($, `${cwd}/${CONFIG}`)
  if (!config) return `Whim is not tracking this project. /whim init starts it.`
  const [state, paused, b, v] = await Promise.all([readJson<State>($, `${cwd}/.whim/state.json`), isPaused($, cwd), browser($), ensureViewer($, config)])
  const urls = ([] as string[]).concat(config.urls ?? config.url ?? [])
  const lines = [
    paused ? 'Whim is paused here. /whim resume continues.' : 'Whim is tracking this project.',
    `Pages: ${urls.join(', ') || 'none'}`,
    viewerLine(v),
    `Browser: ${b?.status === 'ready' ? 'ready' : b?.status === 'installing' ? 'installing in the background' : b?.status === 'failed' ? `install failed (${b.error ?? ''})` : 'not installed; it installs when a session starts'}`,
  ]
  if (state?.status === 'sent') lines.push(`Last capture ${ago(state.at)}${state.elements !== undefined ? `, ${state.elements} screenshot${state.elements === 1 ? '' : 's'}` : ''}.${state.note ? ` Note: ${state.note}` : ''}`)
  if (state?.status === 'capturing') lines.push('Capturing now.')
  if (state?.status === 'error') lines.push(`The last capture failed: ${state.error ?? 'see .whim/last-error.log'}.`)
  if (state?.queued) lines.push(`${state.queued} capture${state.queued === 1 ? '' : 's'} waiting to upload; ${v.up ? 'they drain on the next prompt' : `once the viewer is up${v.command ? ` (\`${v.command}\` in ${v.dir})` : ''}, they drain on the next prompt`}.`)
  return lines.join('\n')
}

/** Once per machine, right after the install: one line saying what to do next. Never again after that. */
const welcome = async ($: any) => {
  try {
    const h = await home($)
    if (!h) return
    const flag = `${h}/.whim/welcomed`
    if (await $.fs.exists(flag)) return
    await $.fs.write(flag, new Date().toISOString() + '\n')
    const cwd = await $.session.cwd()
    if (!(await $.fs.exists(`${cwd}/${CONFIG}`))) $.ui.toast('Whim installed. Run /whim init in a project to track its design history.')
  } catch {}
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'whim',
      description: 'Whim design history: init, status, pause, resume, untrack',
      argumentHint: 'init | status | pause | resume | dry-run | untrack',
    })
    void refresh($)
    $.clock.every(POLL_MS, () => refresh($))
    void welcome($)
    // A tracked project brings its viewer up; the probe and the start never hold the session.
    void (async () => {
      const cwd = await $.session.cwd()
      if ((await $.fs.exists(`${cwd}/${CONFIG}`)) && !(await isPaused($, cwd))) {
        await ensureViewer($, await readJson<Config>($, `${cwd}/${CONFIG}`))
        await refresh($)
      }
    })()
    return next(e)
  })

  on('command.run', { command: 'whim' }, async ($, e) => {
    const cwd = await $.session.cwd()
    const verb = e.args.trim().split(/\s+/)[0] ?? ''
    let text: string
    switch (verb) {
      case 'init':
        text = await init($, cwd)
        break
      case 'pause':
        if (!(await $.fs.exists(`${cwd}/${CONFIG}`))) text = 'Whim is not tracking this project; nothing to pause.'
        else {
          await $.fs.write(`${cwd}/.whim/paused`, 'true\n')
          text = 'Whim paused in this project. Nothing is captured until /whim resume.'
        }
        break
      case 'resume': {
        await $.fs.write(`${cwd}/.whim/paused`, 'false\n')
        // A silent baseline: the first tracked prompt after a pause shows only its own changes.
        const { exitCode } = await $.process.run(['node', `${$.plugin.root}/hook/whim-stop.mjs`, '--baseline'], { cwd, timeoutMs: 60_000 })
        text = exitCode === 0 ? 'Whim resumed. Changes made while paused are not recorded; the next prompt starts from here.' : 'Whim resumed, but the baseline snapshot failed; the next capture will include changes made while paused.'
        break
      }
      case 'dry-run': {
        if (!(await $.fs.exists(`${cwd}/${CONFIG}`))) {
          text = 'Whim is not tracking this project; /whim init starts it.'
          break
        }
        const { stdout } = await $.process.run(['node', `${$.plugin.root}/hook/whim-stop.mjs`, '--dry-run'], { cwd, timeoutMs: 60_000 })
        text = String(stdout).trim() || 'Dry run printed nothing.'
        break
      }
      case 'untrack':
        text = await untrack($, cwd)
        break
      case '':
      case 'status':
        text = await status($, cwd)
        break
      default:
        text = `Usage: /whim init | status | pause | resume | dry-run | untrack`
    }
    void refresh($)
    return { text }
  })
}
