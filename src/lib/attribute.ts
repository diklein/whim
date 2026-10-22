import type { TurnAnalysis } from "./ai-schema";
import { slugify } from "./classify";
import { isPatternSlug, type PatternSlug } from "./patterns";

type ModelSubject = TurnAnalysis["subjects"][number];
type Known = { slug: string; kind: string; parentId: string | null; id: string };

/** A model subject after attribution: which slug it lands on, and which model slug it came from when that differs. */
export type ResolvedSubject = ModelSubject & { from: string | null };

export type ResolveOptions = {
  /** Reserved pattern slugs the capture saw on the pages this turn. */
  patternSlugs?: string[];
  /** The turn's unified diff, read hunk by hunk to tell which primitive a change touched. */
  diff?: string;
};

/**
 * Capture is deterministic; AI sits on top. A brand-new component or pattern needs something deterministic behind
 * it: a data-whim slug, or one of the reserved primitive patterns the capture screenshots on every page. The model
 * names what it sees ("toggle-button", "live-controls-button"); this step decides where that lands, in order:
 *
 * 1. A tagged slug or an existing subject: as is.
 * 2. An untagged component whose change, in the diff, sits on a <button>, role="button", a button-styled <a> or
 *    <Link>, or a form field: the matching pattern slug ("button", "input", ...).
 * 3. Otherwise, an untagged component inside a tagged parent: the parent, whose screenshot already shows it.
 * 4. Otherwise it stays as it came, and the caller records it as unplaced rather than dropping it silently.
 *
 * Returns one entry per landing slug, in the model's order. Two subjects landing on one slug merge: notes join, the
 * first file and snippet win.
 */
export function resolveSubjects(out: TurnAnalysis, whimSlugs: Set<string>, known: Map<string, Known>, opts: ResolveOptions = {}): ResolvedSubject[] {
  const tagged = (slug: string) => {
    if (whimSlugs.has(slug)) return true;
    const k = known.get(slug);
    return !!k && (k.kind === "component" || k.kind === "pattern");
  };
  const onPage = new Set(opts.patternSlugs ?? []);
  const byLanding = new Map<string, ResolvedSubject>();
  for (const s of out.subjects) {
    const slug = slugify(s.slug);
    if (!slug) continue;
    const parentSlug = s.parentSlug ? slugify(s.parentSlug) : null;
    const untaggedNew = (s.kind === "component" || s.kind === "pattern") && !whimSlugs.has(slug) && !known.has(slug) && !isPatternSlug(slug);
    let landing = slug;
    let kind: ModelSubject["kind"] = s.kind;
    let landingParent = parentSlug;
    let from: string | null = null;
    if (untaggedNew) {
      const primitive = primitiveTouched(opts.diff ?? "", s.filePath, slug);
      if (primitive && (onPage.has(primitive) || onPage.size === 0 || known.has(primitive))) {
        landing = primitive;
        kind = "pattern";
        landingParent = null;
        from = slug;
      } else if (parentSlug && parentSlug !== slug && tagged(parentSlug)) {
        landing = parentSlug;
        kind = (known.get(parentSlug)?.kind as ModelSubject["kind"]) ?? "component";
        landingParent = null;
        from = slug;
      }
    } else if (isPatternSlug(slug)) {
      kind = "pattern";
      landingParent = null;
    }
    const prev = byLanding.get(landing);
    if (prev) {
      // The model listed the parent too, or two parts of it: one subject, every note.
      const notes = [prev.note, s.note].map((n) => n?.trim()).filter(Boolean);
      byLanding.set(landing, {
        ...prev,
        note: notes.length ? [...new Set(notes)].join("; ") : null,
        filePath: prev.filePath ?? s.filePath,
        codeSnippet: prev.codeSnippet ?? s.codeSnippet,
        textContent: prev.textContent ?? s.textContent,
        from: prev.from ?? from,
      });
      continue;
    }
    byLanding.set(landing, { ...s, slug: landing, kind, parentSlug: landingParent, textContent: from ? null : s.textContent, from });
  }
  return [...byLanding.values()];
}

const BUTTON_LIKE = /<button\b|role=["']button["']/i;
const LINK_OPEN = /<(?:Link|a)\b[^>]*className=["'{`]([^"'`}]*)/gi;
const BUTTON_CLASSES = /\b(?:border(?:-\w+)?|bg-[\w/[\]%.-]+|rounded(?:-\w+)?|px-\d|py-\d|btn|button)\b/;
const FIELD: [RegExp, PatternSlug][] = [
  [/<textarea\b/i, "textarea"],
  [/<select\b/i, "select"],
  [/<input\b[^>]*type=["']checkbox["']/i, "checkbox"],
  [/<input\b[^>]*type=["']radio["']/i, "radio"],
  [/<input\b[^>]*type=["']range["']/i, "range"],
  [/<input\b/i, "input"],
];

/**
 * Which primitive the diff's added lines for a file sit on, read per hunk: a hunk with added lines that opens a
 * <button>, carries role="button", or styles an <a> or <Link> like a button is a button change; form fields by tag.
 * The model's own name is a tiebreak only: a slug ending in "button" counts when the hunk is ambiguous.
 */
export function primitiveTouched(diff: string, filePath: string | null, modelSlug: string): PatternSlug | null {
  const hunks = hunksFor(diff, filePath);
  const named = /(^|-)(button|btn|toggle|cta)$/.test(modelSlug) ? "button" : null;
  for (const h of hunks) {
    if (!/^\+(?!\+\+)/m.test(h)) continue;
    if (BUTTON_LIKE.test(h)) return "button";
    for (const m of h.matchAll(LINK_OPEN)) if (BUTTON_CLASSES.test(m[1])) return "button";
    for (const [re, slug] of FIELD) if (re.test(h)) return slug;
    if (named && /className/.test(h)) return named;
  }
  return null;
}

/** The hunks of one file's diff (every file's when the path is unknown), each with its context lines. */
function hunksFor(diff: string, filePath: string | null): string[] {
  if (!diff) return [];
  const files = diff.split(/^diff --git /m).slice(1);
  const mine = filePath ? files.filter((f) => f.startsWith(`a/${filePath} `) || f.includes(` b/${filePath}\n`)) : files;
  const pool = mine.length ? mine : files;
  return pool.flatMap((f) => f.split(/^@@[^\n]*\n/m).slice(1));
}

export type PruneCandidate = { id: string; subjectId: string; subjectSlug: string; kind: string; hasImage: boolean; filePath: string | null; status: string };

const UI_FILE = /\.(tsx|jsx|vue|svelte|astro|html|css|scss|sass|less|mdx)$/i;

/**
 * Which of this turn's screenshot versions to delete. The capture screenshots every tagged element and pattern
 * whose pixels changed, including ones that only show live data; the model, with the diff, says what was designed
 * differently, so an element version it did not claim is capture noise. A pattern is kept more readily: pixels that
 * changed on buttons while a UI file changed are a design change even when the model did not name the buttons.
 * A pattern is dropped only when the diff is empty or touched no UI file.
 */
export function planPrune(args: { claimedSlugs: Set<string>; versions: PruneCandidate[]; changedPaths: string[]; diffEmpty: boolean }): string[] {
  const touchedUi = !args.diffEmpty && args.changedPaths.some((p) => UI_FILE.test(p) && !/\.(test|spec)\./.test(p));
  return args.versions
    .filter((v) => v.hasImage && v.filePath == null && v.status === "none")
    .filter((v) => !args.claimedSlugs.has(v.subjectSlug))
    .filter((v) => !(v.kind === "pattern" && touchedUi))
    .map((v) => v.id);
}
