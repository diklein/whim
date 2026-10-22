import { homedir } from "node:os";
import { join } from "node:path";

/** Where a local viewer keeps everything: the database, stored files, the browser, and the viewer's own state. */
export const WHIM_HOME = process.env.WHIM_HOME || join(homedir(), ".whim");

/**
 * Local mode: no Postgres URL, so the database is PGlite under WHIM_HOME. Deployed (Neon through DATABASE_URL) the
 * viewer is in hosted mode. Files go to Vercel Blob when a store is configured (a read-write token, or a store id
 * with the deployment's OIDC token) or when running on Vercel at all, where the disk is not a place to keep anything.
 */
export const LOCAL_DB = !process.env.DATABASE_URL;
export const LOCAL_FILES = !(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID || process.env.VERCEL);
