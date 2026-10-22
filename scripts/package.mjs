// Builds the whim-design npm package: the Next standalone output plus static files, public/, drizzle/ migrations
// and the hook, under dist/whim-design. `pnpm package` then `npm publish dist/whim-design`.
//
// The app travels as app.tgz, not as a folder: npm strips every node_modules directory from a package, and the
// standalone build is nothing without its. The bin extracts it once into ~/.whim/viewer/<version>.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const out = join(root, "dist", "whim-design");
const standalone = join(root, ".next", "standalone");
if (!existsSync(join(standalone, "server.js"))) {
  console.error("No standalone build. Run `pnpm build` first (next.config.ts sets output: standalone).");
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "app"), { recursive: true });
cpSync(standalone, join(out, "app"), { recursive: true });
cpSync(join(root, ".next", "static"), join(out, "app", ".next", "static"), { recursive: true });
cpSync(join(root, "public"), join(out, "app", "public"), { recursive: true });
// The standalone tracer already copied drizzle/ and plugin/hook; be sure, since a local viewer cannot start without them.
cpSync(join(root, "drizzle"), join(out, "app", "drizzle"), { recursive: true });
cpSync(join(root, "plugin", "hook"), join(out, "app", "plugin", "hook"), { recursive: true });
execFileSync("tar", ["-czf", join(out, "app.tgz"), "-C", join(out, "app"), "."], { stdio: "inherit" });
rmSync(join(out, "app"), { recursive: true, force: true });
cpSync(join(root, "bin"), join(out, "bin"), { recursive: true });
cpSync(join(root, "LICENSE"), join(out, "LICENSE"));
// The app's own package.json inside app/ stays; this one is the published package.
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
writeFileSync(
  join(out, "package.json"),
  JSON.stringify(
    {
      name: "whim-design",
      version: pkg.version,
      description: "Whim: design history for AI-coded projects. The viewer, prebuilt. Pairs with the Claude Code plugin.",
      license: "MIT",
      bin: { "whim-design": "bin/whim-design.mjs" },
      files: ["bin", "app.tgz", "LICENSE", "README.md"],
      engines: { node: ">=20" },
      repository: { type: "git", url: "https://github.com/diklein/whim" },
      homepage: "https://github.com/diklein/whim",
      keywords: ["design", "history", "claude-code", "vibe-coding"],
    },
    null,
    2,
  ) + "\n",
);
writeFileSync(
  join(out, "README.md"),
  `# whim-design\n\nWhim's viewer, prebuilt. Design history for AI-coded projects.\n\n    npm i -g whim-design\n    whim-design start\n\nThen in Claude Code: \`claude plugin marketplace add diklein/whim\`, \`claude plugin install whim@whim\`, and \`/whim init\` in a project.\n\nData lives in ~/.whim. Source and docs: https://github.com/diklein/whim\n`,
);
console.log(`Packaged to ${out}`);
