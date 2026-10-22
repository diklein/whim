// What never leaves the machine: files that hold credentials, and strings that look like them.
// The diff, changed file contents, the prompt and the agent's reply all pass through redact() before upload.
// A pattern filter cannot be complete; .whimignore in the project adds paths, and /whim dry-run shows the result.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Paths skipped whatever `include` says. Matched against the whole path and the basename. */
export const ALWAYS_IGNORED = [
  ".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.jks", "*.keystore", "id_rsa*", "id_ed25519*", "id_ecdsa*",
  ".npmrc", ".yarnrc", ".yarnrc.yml", ".netrc", ".pypirc", "*.secret", "secrets.*", "credentials*", "**/.aws/**", "**/.ssh/**",
  "**/node_modules/**", "**/.git/**", "**/.whim/**",
];

const PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[redacted private key]"],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, "[redacted]"],
  [/\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g, "[redacted]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g, "[redacted]"],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}\b/g, "[redacted]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[redacted]"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "[redacted]"],
  [/\bvercel_blob_rw_[A-Za-z0-9_]{20,}\b/g, "[redacted]"],
  [/\bnpm_[A-Za-z0-9]{36}\b/g, "[redacted]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[redacted jwt]"],
  [/\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/]+:)[^@\s]+@/gi, "$1[redacted]@"],
  [/\b((?:api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|private[_-]?key|password|passwd|secret|token)\s*[:=]\s*["'`]?)([A-Za-z0-9+/=_\-.]{12,})/gi, "$1[redacted]"],
  [/\b(Bearer\s+)[A-Za-z0-9+/=_\-.]{16,}/g, "$1[redacted]"],
];

/** The text with anything that looks like a credential replaced, and how many replacements were made. */
export function redact(text) {
  if (!text) return { text, count: 0 };
  let out = String(text);
  let count = 0;
  for (const [re, replacement] of PATTERNS) {
    out = out.replace(re, (...m) => {
      count++;
      return typeof replacement === "function" ? replacement(...m) : replacement.replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? "");
    });
  }
  return { text: out, count };
}

/** Globs from .whimignore in the project: one per line, # comments, blank lines skipped. */
export function readWhimignore(cwd) {
  const p = join(cwd, ".whimignore");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

/** Every pattern a path must not match: the built-ins plus .whimignore. */
export function ignoredGlobs(cwd) {
  return [...ALWAYS_IGNORED, ...readWhimignore(cwd)];
}

export function isIgnored(path, globs) {
  const base = path.split("/").pop();
  return globs.some((g) => globToRe(g).test(path) || (!g.includes("/") && globToRe(g).test(base)));
}

export function globToRe(glob) {
  const re = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\u0000")
    .replace(/\*\*/g, "\u0001")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\u0000/g, "(?:.*/)?")
    .replace(/\u0001/g, ".*");
  return new RegExp(`^${re}$`);
}
