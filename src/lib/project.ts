import { cookies } from "next/headers";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Project } from "@/db/schema";

const { projects } = schema;
export const PROJECT_COOKIE = "whim-project";

/** Every tracked project, most recently captured first. */
export async function listProjects(): Promise<Project[]> {
  return db.select().from(projects).orderBy(desc(projects.lastCapturedAt), desc(projects.createdAt));
}

/**
 * The project the viewer shows: the one named by the cookie when it still exists, else the most recently captured.
 * Null before anything has been captured anywhere.
 */
export async function getCurrentProject(): Promise<Project | null> {
  // The cookie read comes first: it marks the render dynamic before any database work starts.
  const slug = (await cookies()).get(PROJECT_COOKIE)?.value;
  const all = await listProjects();
  if (!all.length) return null;
  return all.find((p) => p.slug === slug) ?? all[0];
}

export async function getProjectBySlug(slug: string): Promise<Project | null> {
  const [row] = await db.select().from(projects).where(eq(projects.slug, slug)).limit(1);
  return row ?? null;
}
