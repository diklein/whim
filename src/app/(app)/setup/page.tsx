import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { connection } from "next/server";
import { PageSkeleton } from "@/components/page-skeleton";
import { SetupSteps } from "@/components/setup-steps";
import { StatusPanel } from "@/components/status-panel";
import { Poller } from "@/components/poller";
import { AwaitingFirstPrompt, FirstPromptArrived } from "@/components/first-prompt-handoff";
import { getTurns } from "@/db/queries";
import { getCurrentProject, listProjects } from "@/lib/project";
import { previewState } from "@/lib/preview";
import { LOCAL_DB, WHIM_HOME } from "@/lib/home";
import { browserState, localProjectState } from "@/lib/local-projects";
import { modelSource } from "@/lib/model";
import { nowMs } from "@/lib/format";

export const metadata: Metadata = { title: "Setup" };

async function SetupPageContent() {
  const h = await headers(); // dynamic first, so no database query runs in the prerender pass
  await connection();
  const [turns, preview, all] = await Promise.all([getCurrentProject().then((p) => (p ? getTurns(p.id, 1) : [])), previewState(), listProjects()]);
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  // The development-only previews (/api/preview) show this page as a stranger sees it before and after the first prompt.
  const connected = turns.length > 0 && preview !== "first-run";
  const host = h.get("host") ?? "";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) && !process.env.VERCEL;
  // The full token prints on localhost. A deployment with no login would show it to anyone, so there it is
  // masked unless WHIM_SHOW_TOKEN=1 says the deployment is protected.
  const canShow = local || process.env.WHIM_SHOW_TOKEN === "1";
  const token = preview === "first-run" ? null : (process.env.WHIM_TOKEN ?? null);
  const shownToken = token && !canShow ? `${token.slice(0, 6)}…` : token;
  const now = nowMs();
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 px-5 py-5 md:px-8">
      <header>
        <h1>{local ? "Status" : "Setup"}</h1>
      </header>
      {local ? (
        /* On this machine, Setup is a status page: what is in place, and the one command for whatever is not. */
        <StatusPanel
          origin={origin}
          home={WHIM_HOME}
          viewerDir={process.cwd()}
          db={LOCAL_DB ? "pglite" : "neon"}
          model={modelSource()}
          browser={browserState(WHIM_HOME)}
          projects={preview === "first-run" ? [] : all.map((p) => ({ slug: p.slug, name: p.name, dir: p.dir, lastCapturedAt: p.lastCapturedAt, state: localProjectState(p.dir) }))}
          now={now}
        />
      ) : (
        <SetupSteps origin={origin} token={shownToken} tokenMasked={!!token && !canShow} whimDir={process.env.VERCEL ? null : process.cwd()} />
      )}
      {connected ? <FirstPromptArrived /> : <><Poller every={3000} /><AwaitingFirstPrompt /></>}
    </div>
  );
}

export default function SetupPage() {
  return (
    <Suspense fallback={<PageSkeleton kind="setup" />}>
      <SetupPageContent />
    </Suspense>
  );
}
