import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* The dev tools badge sat on top of the sidebar footer. */
  devIndicators: false,
  /* The setup download reads plugin/hook/*.mjs at request time, and a local viewer applies drizzle/ on first open,
     so both must travel with any build. */
  outputFileTracingIncludes: { "/**": ["./drizzle/**", "./plugin/hook/**"] },
  /* PGlite loads its WASM from its own package directory; bundling it breaks that. */
  serverExternalPackages: ["@electric-sql/pglite"],
  /* The whim-design package ships this build; Vercel ignores it. */
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
