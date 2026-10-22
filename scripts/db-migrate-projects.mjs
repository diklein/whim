// One-time move from a single-project database to projects. Idempotent: safe to run again.
// Existing rows land in one project, named from WHIM_PROJECT_NAME (default "Whim") with this checkout as its dir.
// Run: node --env-file=.env.local scripts/db-migrate-projects.mjs
import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL);
const name = process.env.WHIM_PROJECT_NAME ?? "Whim";
const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "whim";

await sql`create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  dir text,
  created_at timestamptz not null default now(),
  last_captured_at timestamptz
)`;
const [{ n: turnsCount }] = await sql`select count(*)::int n from turns`;
let project = null;
if (turnsCount) {
  [project] = await sql`insert into projects (slug, name, dir, last_captured_at)
    values (${slug}, ${name}, ${process.cwd()}, (select max(created_at) from turns))
    on conflict (slug) do update set dir = excluded.dir returning id`;
}
for (const table of ["turns", "subjects", "versions"]) {
  await sql.query(`alter table ${table} add column if not exists project_id uuid`);
  if (project) await sql.query(`update ${table} set project_id = $1 where project_id is null`, [project.id]);
  await sql.query(`alter table ${table} alter column project_id set not null`);
  await sql.query(`do $$ begin
    if not exists (select 1 from pg_constraint where conname = '${table}_project_id_projects_id_fk') then
      alter table ${table} add constraint ${table}_project_id_projects_id_fk foreign key (project_id) references projects(id) on delete cascade;
    end if; end $$`);
}
// Drizzle names the slug constraint itself; match it so `drizzle-kit push` has nothing left to do.
await sql`do $$ begin
  if exists (select 1 from pg_constraint where conname = 'projects_slug_key') then
    alter table projects rename constraint projects_slug_key to projects_slug_unique;
  end if; end $$`;
await sql`alter table subjects drop constraint if exists subjects_slug_unique`;
await sql`create unique index if not exists subjects_project_id_slug_unique on subjects (project_id, slug)`;
await sql`create index if not exists turns_project_idx on turns (project_id, created_at)`;
await sql`create index if not exists versions_project_idx on versions (project_id)`;
console.log(project ? `Moved ${turnsCount} prompts into project "${name}" (${slug}).` : "No prompts yet; projects table is ready.");
