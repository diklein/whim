import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { generateText, Output } from "ai";
import { z } from "zod";
import { WHIM_HOME } from "./home";

/**
 * Where the labels come from, in order: the user's AI Gateway (a key locally, the deployment's own OIDC token on
 * Vercel); their Claude Code login through `claude -p`, which costs nothing extra on a subscription; or no model,
 * in which case the turn's own text stands in. Whim never carries a key of its own. Capture never waits on this.
 */
export type ModelSource = { kind: "gateway" | "claude" | "none"; detail: string };

export const SUMMARY_MODEL = process.env.WHIM_MODEL ?? "anthropic/claude-sonnet-5.5";
// Tried in order when the primary is unavailable (for example on a gateway free tier).
export const FALLBACK_MODELS = (process.env.WHIM_FALLBACK_MODELS ?? "openai/gpt-5.2,google/gemini-2.5-flash")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const CLAUDE_MODEL = process.env.WHIM_CLAUDE_MODEL ?? "haiku";
const CLAUDE_TIMEOUT_MS = 120_000;

export const hasGateway = () => Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL);

/** The `claude` binary, when this machine has one: on PATH, or where the native installer puts it. */
export function claudeBinary(): string | null {
  if (process.env.WHIM_CLAUDE_BIN && existsSync(process.env.WHIM_CLAUDE_BIN)) return process.env.WHIM_CLAUDE_BIN;
  const candidates = [
    ...(process.env.PATH ?? "").split(":").filter(Boolean).map((d) => join(d, "claude")),
    join(homedir(), ".local", "bin", "claude"),
    join(homedir(), ".claude", "local", "claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

export function modelSource(): ModelSource {
  if (hasGateway()) return { kind: "gateway", detail: process.env.VERCEL ? `${SUMMARY_MODEL} through this deployment's AI Gateway` : `${SUMMARY_MODEL} through AI Gateway (AI_GATEWAY_API_KEY)` };
  const bin = claudeBinary();
  if (bin) return { kind: "claude", detail: `Claude Code login (${bin}), model ${CLAUDE_MODEL}` };
  return { kind: "none", detail: "no model: summaries come from the agent's reply and subjects from data-whim tags" };
}

/**
 * One structured call through whichever source is available. Each source that fails hands over to the next, and
 * the last answer is null: the caller then labels deterministically. Which source answered is returned with it.
 */
export async function structured<T>(args: { system: string; prompt: string; schema: z.ZodType<T> }): Promise<{ output: T; source: ModelSource["kind"] } | null> {
  const errors: string[] = [];
  if (hasGateway()) {
    try {
      const { output } = await generateText({
        model: SUMMARY_MODEL,
        output: Output.object({ schema: args.schema }),
        system: args.system,
        prompt: args.prompt,
        temperature: 0,
        providerOptions: { gateway: { models: FALLBACK_MODELS } },
      });
      return { output, source: "gateway" };
    } catch (e) {
      errors.push(`gateway: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const bin = claudeBinary();
  if (bin) {
    try {
      const raw = await runClaude(bin, args);
      const parsed = args.schema.safeParse(raw);
      if (parsed.success) return { output: parsed.data, source: "claude" };
      errors.push(`claude: output did not match the schema: ${parsed.error.issues[0]?.message ?? ""}`);
    } catch (e) {
      errors.push(`claude: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (errors.length) console.error("[whim] model call failed, labeling without a model:", errors.join("; "));
  return null;
}

/**
 * `claude -p` with a JSON schema returns a `structured_output` object. It runs from an empty directory under
 * WHIM_HOME with no settings sources, so it never loads a project's CLAUDE.md, hooks or the tracked project's
 * context; the prompt arrives on stdin.
 */
function runClaude(bin: string, args: { system: string; prompt: string; schema: z.ZodType }): Promise<unknown> {
  const cwd = join(WHIM_HOME, "model");
  mkdirSync(cwd, { recursive: true });
  const jsonSchema = JSON.stringify(z.toJSONSchema(args.schema, { target: "draft-7" }));
  // A viewer started from inside a Claude Code session must not look like a nested session to the CLI, and the
  // CLI reads its login from the keychain by user name, which a service-style environment can lack.
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  env.USER ??= userInfo().username;
  return new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      ["-p", "--output-format", "json", "--json-schema", jsonSchema, "--setting-sources", "", "--model", CLAUDE_MODEL, "--system-prompt", args.system, "--no-session-persistence"],
      { cwd, env, timeout: CLAUDE_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`${err.message} ${String(stderr).slice(0, 300)}`.trim()));
        try {
          const json = JSON.parse(String(stdout));
          if (json.is_error) return reject(new Error(String(json.result ?? "claude returned an error").slice(0, 300)));
          if (json.structured_output == null) return reject(new Error("claude returned no structured_output"));
          resolve(json.structured_output);
        } catch (e) {
          reject(new Error(`unparseable claude output: ${e instanceof Error ? e.message : e}`));
        }
      },
    );
    child.stdin?.end(args.prompt);
  });
}
