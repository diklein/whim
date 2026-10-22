import { createHash } from "node:crypto";

/**
 * UI primitives Whim captures without a tag: every page has buttons and fields, and "restyle the buttons" is a
 * design change whether or not anyone tagged one. The hook finds them by element and role, groups them under these
 * reserved slugs, and a pattern's version is the set of its distinct renders. The slugs are known to the summarizer
 * the way data-whim slugs are, so a model subject can land on them.
 */
export const PATTERN_SLUGS = ["button", "input", "select", "textarea", "checkbox", "radio", "range"] as const;
export type PatternSlug = (typeof PATTERN_SLUGS)[number];
export const isPatternSlug = (slug: string): slug is PatternSlug => (PATTERN_SLUGS as readonly string[]).includes(slug);

/**
 * One hash for a pattern's state on the captured pages: its distinct instance renders in DOM order. Two pages
 * showing the same buttons hash the same; one button rendering differently changes it. Computed here from the
 * instances the hook sent, never trusted from the payload.
 */
export function compositeHash(instanceHashes: string[]): string {
  const unique = [...new Set(instanceHashes)];
  return createHash("sha256").update(unique.join("\n")).digest("hex");
}

export type IncomingPattern = { slug: string; instances: { hash: string }[] };

/**
 * Which incoming patterns need a new version: those whose composite hash is not already stored for the subject.
 * `known` maps a slug to every composite hash the subject has, so a pattern that flips back to an earlier state
 * is a repeat, not news, the same rule element captures follow.
 */
export function planPatternVersions(incoming: IncomingPattern[], known: Map<string, Set<string>>): { slug: string; hash: string }[] {
  const out: { slug: string; hash: string }[] = [];
  const seen = new Set<string>();
  for (const p of incoming) {
    if (!isPatternSlug(p.slug) || seen.has(p.slug) || !p.instances.length) continue;
    seen.add(p.slug);
    const hash = compositeHash(p.instances.map((i) => i.hash));
    if (known.get(p.slug)?.has(hash)) continue;
    out.push({ slug: p.slug, hash });
  }
  return out;
}
