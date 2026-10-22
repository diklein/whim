import { config } from "dotenv";
config({ path: ".env.local" });
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  // `generate` needs no database; `push` (Neon only) does.
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://unused" },
  strict: true,
});
