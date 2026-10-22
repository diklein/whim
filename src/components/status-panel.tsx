import { CopyButton } from "./copy-button";
import { REPO } from "@/lib/repo";
import type { ModelSource } from "@/lib/model";
import type { LocalProjectState } from "@/lib/local-projects";
import { relativeTime } from "@/lib/format";

export type StatusProject = { slug: string; name: string; dir: string | null; lastCapturedAt: Date | null; state: LocalProjectState };

/**
 * Setup on a local viewer is a status page: each piece of the setup, whether it is in place, and the one command
 * that fixes it when it is not. Nothing here asks for a key; the model comes from the user's own login or gateway.
 */
export function StatusPanel({ origin, home, viewerDir, db, model, browser, projects, now }: {
  origin: string;
  home: string;
  viewerDir: string;
  db: "pglite" | "neon";
  model: ModelSource;
  browser: { status: "ready" | "installing" | "failed" | "missing"; at: string | null; error: string | null };
  projects: StatusProject[];
  now: number;
}) {
  const code = (t: string) => <code className="rounded-sm bg-muted px-1 font-mono text-[0.8em]">{t}</code>;
  const command = (t: string, label: string) => (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <pre className="min-w-0 flex-1 overflow-x-auto rounded-md border bg-card px-3 py-2 font-mono text-xs"><code>{t}</code></pre>
      <CopyButton text={t} label={`Copy ${label}`} announce="Copied" size="xs" variant="green">Copy</CopyButton>
    </div>
  );
  const rows: { id: string; title: string; ok: boolean | null; body: React.ReactNode }[] = [
    {
      id: "viewer",
      title: "Viewer",
      ok: true,
      body: (
        <p>
          Running at {code(origin)} from {code(viewerDir)}. {db === "pglite" ? <>Everything is stored in {code(home)}: the database, screenshots and snapshots.</> : <>The database is Postgres through {code("DATABASE_URL")}.</>} Keep it running while you work; the plugin starts it again when it is down.
        </p>
      ),
    },
    {
      id: "plugin",
      title: "Claude Code plugin",
      ok: null,
      body: (
        <>
          <p>Capture happens in Claude Code. Install the plugin once, then run {code("/whim init")} in each project to track.</p>
          {command(`claude plugin marketplace add ${REPO.replace("https://github.com/", "")} && claude plugin install whim@whim`, "plugin install commands")}
        </>
      ),
    },
    {
      id: "model",
      title: "Labels",
      ok: model.kind !== "none",
      body:
        model.kind === "none" ? (
          <>
            <p>No model is available, so each turn&apos;s summary is the agent&apos;s own reply and subjects come from {code("data-whim")} tags only. Install Claude Code (its login is used, no key needed), or set {code("AI_GATEWAY_API_KEY")} in {code(`${viewerDir}/.env.local`)} to use your Vercel AI Gateway.</p>
            {command("npm i -g @anthropic-ai/claude-code && claude", "Claude Code install")}
          </>
        ) : (
          <p>{model.kind === "claude" ? <>Summaries are written with your Claude Code login: {model.detail}. Set {code("AI_GATEWAY_API_KEY")} in {code(".env.local")} to use your Vercel AI Gateway instead.</> : <>Summaries are written through {model.detail}.</>}</p>
        ),
    },
    {
      id: "browser",
      title: "Screenshots",
      ok: browser.status === "ready" ? true : browser.status === "installing" ? null : false,
      body:
        browser.status === "ready" ? (
          <p>The shared browser is installed in {code(`${home}/browser`)}; every tracked project uses it.</p>
        ) : browser.status === "installing" ? (
          <p>The browser is installing in the background{browser.at ? ` (started ${relativeTime(new Date(browser.at), now)})` : ""}. Until it lands, Whim records prompts, diffs and summaries without screenshots.</p>
        ) : (
          <>
            <p>{browser.status === "failed" ? <>The browser install failed{browser.error ? `: ${browser.error}` : ""}.</> : <>The browser is not installed yet; the plugin installs it when a Claude Code session starts.</>} To run the install now:</p>
            {command(`node ${viewerDir}/plugin/hook/whim-browser.mjs`, "browser install command")}
          </>
        ),
    },
    {
      id: "projects",
      title: projects.length ? `Tracked projects` : "Tracked projects",
      ok: projects.length ? true : null,
      body: projects.length ? (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {projects.map((p) => (
            <li key={p.slug} className="flex flex-col gap-0.5 px-3 py-2 text-sm">
              <span className="font-medium">{p.name}</span>
              {p.dir && <span className="truncate font-mono text-xs text-muted-foreground">{p.dir}</span>}
              <span className="text-xs text-muted-foreground">{projectLine(p, now)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p>None yet. Run {code("/whim init")} in a project, then send any prompt that changes its UI. The first capture lands here.</p>
      ),
    },
  ];
  return (
    <ol className="flex flex-col gap-10" data-whim="whim-status-panel">
      {rows.map((r) => (
        <li key={r.id}>
          <section aria-labelledby={`status-${r.id}`} className="flex flex-col gap-2">
            <h2 id={`status-${r.id}`} className="flex items-center gap-2">
              <Mark ok={r.ok} />
              {r.title}
            </h2>
            {r.body}
          </section>
        </li>
      ))}
    </ol>
  );
}

/** A dot by state. The word is for screen readers; sighted readers get the color and the body. */
function Mark({ ok }: { ok: boolean | null }) {
  const cls = ok === true ? "bg-green-600" : ok === false ? "bg-destructive" : "bg-muted-foreground/50";
  return (
    <span className="inline-flex items-center">
      <span aria-hidden="true" className={`inline-block size-2 rounded-full ${cls}`} />
      <span className="sr-only">{ok === true ? "Ready: " : ok === false ? "Needs attention: " : "Pending: "}</span>
    </span>
  );
}

function projectLine(p: StatusProject, now: number): string {
  const s = p.state;
  const last = p.lastCapturedAt ? `last capture ${relativeTime(p.lastCapturedAt, now)}` : "nothing captured yet";
  if (!s.available) return last;
  if (s.paused) return `Paused (/whim resume or the sidebar tile continues); ${last}`;
  if (s.status === "capturing") return "Capturing now";
  if (s.status === "error") return `Last capture failed: ${s.error ?? "see .whim/last-error.log"}`;
  if (s.queued) return `${s.queued} capture${s.queued === 1 ? "" : "s"} waiting to upload; they drain on the next prompt`;
  const note = s.note ? `; ${s.note}` : "";
  return `Tracking; ${last}${note}`;
}
