"use server";

import { eq, inArray } from "drizzle-orm";
import { updateTag } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PROJECT_COOKIE, getProjectBySlug } from "./project";
import { recordBaseline, writePaused } from "./local-projects";
import { WHIM_TAG } from "@/db/queries";
import { db, schema } from "@/db";
import type { VersionStatus } from "@/db/schema";
import { summarizeTurn } from "./summarize";

const { versions, turns, subjects } = schema;

// Single-player app behind one token: there is no per-user auth to check here.

export async function setVersionStatus(id: string, status: VersionStatus) {
  await db
    .update(versions)
    .set({ status, removedAt: status === "removed" ? new Date() : null })
    .where(eq(versions.id, id));
  updateTag(WHIM_TAG);
}

/** Pick one version and pass every other held version in one step (compare). */
export async function pickAmong(pickId: string, otherIds: string[]) {
  await db.update(versions).set({ status: "picked" }).where(eq(versions.id, pickId));
  if (otherIds.length) await db.update(versions).set({ status: "passed" }).where(inArray(versions.id, otherIds));
  updateTag(WHIM_TAG);
}

export async function retrySummary(turnId: string) {
  const result = await summarizeTurn(turnId);
  updateTag(WHIM_TAG);
  return result;
}

export async function renameSubject(id: string, name: string) {
  const clean = name.trim().slice(0, 60);
  if (!clean) return;
  await db.update(subjects).set({ name: clean }).where(eq(subjects.id, id));
  updateTag(WHIM_TAG);
}

export async function setVersionNote(id: string, note: string) {
  await db.update(versions).set({ note: note.trim().slice(0, 500) || null }).where(eq(versions.id, id));
  updateTag(WHIM_TAG);
}

export async function touchTurns() {
  // Used by the poller to confirm the database is reachable.
  await db.select({ id: turns.id }).from(turns).limit(1);
}

/** Show another tracked project. The choice lives in a cookie for a year; Live is the landing page of every project. */
export async function switchProject(slug: string) {
  const project = await getProjectBySlug(slug);
  if (!project) return;
  (await cookies()).set(PROJECT_COOKIE, project.slug, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  redirect("/");
}

/**
 * Pause or resume capture for a project from the viewer, when the project's folder is on this machine: the same
 * `.whim/paused` flag /whim pause writes, read by the hooks before every prompt. Resuming records a silent baseline
 * so the next capture shows only its own changes. Returns what happened, for the toast.
 */
export async function setProjectPaused(slug: string, paused: boolean): Promise<{ ok: boolean; message: string }> {
  const project = await getProjectBySlug(slug);
  if (!project?.dir || process.env.VERCEL) return { ok: false, message: "Pause from the viewer needs the project on this machine; use /whim pause in Claude Code." };
  try {
    writePaused(project.dir, paused);
  } catch {
    return { ok: false, message: `Could not write ${project.dir}/.whim/paused.` };
  }
  if (paused) return { ok: true, message: `Paused capture for ${project.name}.` };
  const baseline = await recordBaseline(project.dir);
  return { ok: true, message: baseline ? `Resumed capture for ${project.name}. Changes made while paused are not recorded.` : `Resumed capture for ${project.name}; the next capture will include changes made while paused.` };
}
