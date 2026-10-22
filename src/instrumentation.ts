/** Node-only bookkeeping lives in instrumentation-node.ts; this file is also compiled for the edge runtime. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node");
}
