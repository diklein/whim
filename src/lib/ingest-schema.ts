import { z } from "zod";

// What the Stop hook posts. Kept small on purpose: prompt, what changed, and the files worth keeping.
export const changedFileSchema = z.object({
  path: z.string().min(1).max(512),
  status: z.enum(["added", "modified", "deleted"]),
  // Text files arrive as-is; images arrive base64 encoded.
  encoding: z.enum(["utf8", "base64"]).default("utf8"),
  content: z.string().max(4_000_000).optional(),
  mime: z.string().max(100).optional(),
});

export const elementSchema = z.object({
  slug: z.string().min(1).max(80),
  screenshot: z.string().max(6_000_000), // base64 png
  hash: z.string().max(64),
  html: z.string().max(400_000),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Every configured page the element was found on. */
  pages: z.array(z.string().url().max(500)).max(20).default([]),
});

/** One distinct render of a primitive, with how many instances rendered exactly like it. */
export const patternInstanceSchema = z.object({
  hash: z.string().max(64),
  screenshot: z.string().max(3_000_000), // base64 png
  html: z.string().max(40_000),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  count: z.number().int().min(1).default(1),
});

/** A UI primitive family on the captured pages (buttons, inputs, ...), under a reserved slug. */
export const patternSchema = z.object({
  slug: z.string().min(1).max(40).regex(/^[a-z]+$/),
  instances: z.array(patternInstanceSchema).min(1).max(24),
  pages: z.array(z.string().url().max(500)).max(20).default([]),
  count: z.number().int().min(0).default(0),
  sheet: z.object({ screenshot: z.string().max(6_000_000), width: z.number().int().positive(), height: z.number().int().positive() }).nullable().optional(),
});

export const fontSchema = z.object({
  hash: z.string().max(64),
  family: z.string().max(120),
  mime: z.string().max(80),
  data: z.string().max(4_200_000), // base64
});

/** Which project the hook runs in. Older hooks omit it and land in a project called "default". */
export const projectSchema = z.object({
  slug: z.string().min(1).max(80).regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(120),
  dir: z.string().max(1024).optional(),
});

export const ingestSchema = z.object({
  project: projectSchema.optional(),
  prompt: z.string().min(1).max(20_000),
  /** The agent's last message of the turn, trimmed by the hook. The summary when the viewer has no model. */
  response: z.string().max(4_000).nullable().optional(),
  snapshotSha: z.string().max(64).optional(),
  diff: z.string().max(400_000).optional(),
  changedFiles: z.array(changedFileSchema).max(200).default([]),
  capturedAt: z.string().datetime().optional(),
  elements: z.array(elementSchema).max(60).default([]),
  patterns: z.array(patternSchema).max(8).default([]),
  pageCss: z.string().max(600_000).nullable().optional(),
  fonts: z.array(fontSchema).max(12).default([]),
  /** Earlier prompts still waiting in the hook's retry queue. Shown so a stuck queue is never silent. */
  queued: z.number().int().min(0).optional(),
  roots: z.object({ htmlClass: z.string().max(2000), htmlStyle: z.string().max(2000), bodyClass: z.string().max(2000) }).nullable().optional(),
  captureError: z.string().max(500).nullable().optional(),
});

export type IngestPayload = z.infer<typeof ingestSchema>;
export type ChangedFile = z.infer<typeof changedFileSchema>;
export type CapturedElement = z.infer<typeof elementSchema>;
