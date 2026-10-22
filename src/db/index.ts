import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";
import { LOCAL_DB, WHIM_HOME } from "@/lib/home";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * One schema, two drivers. With DATABASE_URL set (a deployment, or a clone pointed at Neon) queries go to Neon over
 * HTTP. Without it the viewer runs on PGlite, Postgres in WASM, in ~/.whim/db, and applies the migrations in
 * drizzle/ on first open. The instance is kept on globalThis so dev reloads never open the data directory twice.
 */
function open(): Db {
  if (!LOCAL_DB) return drizzleNeon(neon(process.env.DATABASE_URL!), { schema }) as unknown as Db;
  const dir = join(WHIM_HOME, "db");
  mkdirSync(dir, { recursive: true });
  const raw = new PGlite(dir);
  const ready = migrate(drizzlePglite(raw), { migrationsFolder: join(process.cwd(), "drizzle") }).catch((e) => {
    console.error("[whim] database migration failed:", e);
    throw e;
  });
  // Every query waits for the migrations once; the migrator itself talks to the raw client.
  const gated = new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop === "query" || prop === "exec" || prop === "transaction") {
        return async (...args: unknown[]) => {
          await ready;
          return (target as unknown as Record<string, (...a: unknown[]) => unknown>)[prop as string](...args);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return drizzlePglite({ client: gated, schema }) as unknown as Db;
}

const g = globalThis as unknown as { __whimDb?: Db };
export const db: Db = g.__whimDb ?? (g.__whimDb = open());
export { schema };
