import { fetchStored, isStoreKey } from "@/lib/store";

/** Local mode only: the file store on disk, by content-hash key. Immutable, so it caches forever. */
export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  const key = (await ctx.params).key.join("/");
  if (!isStoreKey(key)) return new Response("Not found", { status: 404 });
  const res = await fetchStored(`/api/file/${key}`);
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  headers.set("x-content-type-options", "nosniff");
  // Snapshots are rendered through /api/dom, which adds the CSP; a raw HTML file here never runs scripts either.
  if (key.startsWith("dom/")) headers.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; font-src 'self' data:; img-src * data:");
  return new Response(res.body, { headers });
}
