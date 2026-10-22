import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { put } from "@vercel/blob";
import { LOCAL_FILES, WHIM_HOME } from "./home";

/**
 * Where screenshots, DOM snapshots, fonts and image files go. Deployed, Vercel Blob, addressed by content hash.
 * Locally, the same keys under ~/.whim/files, served by /api/file/<key> on the viewer's own origin. Callers store
 * whatever URL comes back and never care which it was.
 */
const KEY = /^(files|dom|fonts)\/[0-9a-f]{64}\.[a-z0-9]+$/;
const LOCAL_PREFIX = "/api/file/";

export async function putFile(key: string, body: Buffer | string, contentType: string): Promise<{ url: string }> {
  if (!KEY.test(key)) throw new Error(`bad store key: ${key}`);
  if (!LOCAL_FILES) {
    const { url } = await put(key, body, { access: "public", contentType, addRandomSuffix: false, allowOverwrite: true });
    return { url };
  }
  const path = join(WHIM_HOME, "files", key);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  return { url: LOCAL_PREFIX + key };
}

/** A stored file as a Response, from disk for local keys, by fetch for Blob URLs. */
export async function fetchStored(url: string): Promise<Response> {
  if (!url.startsWith(LOCAL_PREFIX)) return fetch(url);
  const key = url.slice(LOCAL_PREFIX.length);
  if (!KEY.test(key)) return new Response("Not found", { status: 404 });
  try {
    const body = await readFile(join(WHIM_HOME, "files", key));
    return new Response(new Uint8Array(body), { headers: { "content-type": contentTypeFor(key) } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

export function contentTypeFor(key: string): string {
  const ext = key.split(".").pop() ?? "";
  return (
    {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml",
      html: "text/html; charset=utf-8", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf",
    }[ext] ?? "application/octet-stream"
  );
}

export const isStoreKey = (key: string) => KEY.test(key);
