import assert from "node:assert/strict";
import { test } from "node:test";
import { planPrune, primitiveTouched, resolveSubjects } from "./attribute";
import type { TurnAnalysis } from "./ai-schema";

const known = new Map([
  ["lab-header", { slug: "lab-header", kind: "component", parentId: null, id: "h" }],
  ["header-headline", { slug: "header-headline", kind: "text", parentId: "h", id: "t" }],
]);

// The diff of Vignelli turn 054b2782: a button-styled Link inside lab-header gains a background.
const DIFF_054 = `diff --git a/app/page.tsx b/app/page.tsx
index fcf9733..bc0b548 100644
--- a/app/page.tsx
+++ b/app/page.tsx
@@ -32,7 +32,7 @@ export default function LabIndex() {
         </div>
         <Link
           href="/controls"
-          className="inline-block border border-ink px-4 py-2 text-[11px] font-bold uppercase tracking-[0.22em] transition-colors hover:bg-ink hover:text-cream"
+          className="inline-block border border-ink bg-ink/5 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.22em] transition-colors hover:bg-ink hover:text-cream"
         >
           Live Controls
         </Link>
`;

// The diff of Vignelli turn 21456955: three buttons from all caps to sentence case, one label reworded.
const DIFF_214 = `diff --git a/app/controls/page.tsx b/app/controls/page.tsx
index 86e3cb2..0ab4664 100644
--- a/app/controls/page.tsx
+++ b/app/controls/page.tsx
@@ -170,7 +170,7 @@ function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) =>
     <button
       type="button"
       onClick={() => onChange(!value)}
-      className={\`border border-ink px-2 py-1 text-[11px] uppercase tracking-[0.18em] \${
+      className={\`border border-ink px-2 py-1 text-[11px] normal-case tracking-normal \${
         value ? "bg-ink text-cream" : "bg-cream text-ink"
       }\`}
     >
diff --git a/app/page.tsx b/app/page.tsx
index bc0b548..db85014 100644
--- a/app/page.tsx
+++ b/app/page.tsx
@@ -32,9 +32,9 @@ export default function LabIndex() {
         </div>
         <Link
           href="/controls"
-          className="inline-block border border-ink bg-ink/5 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.22em] transition-colors hover:bg-ink hover:text-cream"
+          className="inline-block border border-ink bg-ink/5 px-4 py-2 text-[11px] font-bold transition-colors hover:bg-ink hover:text-cream"
         >
-          Live Controls
+          Live controls
         </Link>
`;

const liveControlsButton: TurnAnalysis["subjects"][number] = {
  slug: "live-controls-button",
  name: "Live controls button",
  kind: "component",
  parentSlug: "lab-header",
  changeType: "color",
  note: "Gained a subtle gray background.",
  filePath: "app/page.tsx",
  codeSnippet: 'className="inline-block border border-ink bg-ink/5 px-4 py-2 ..."',
  textContent: null,
};

test("the untagged live-controls-button resolves to the button pattern when the diff styles a button-like Link", () => {
  const out: TurnAnalysis = { summary: "Live Controls button now has a subtle gray background.", subjects: [liveControlsButton] };
  const [s] = resolveSubjects(out, new Set(["lab-header"]), known, { patternSlugs: ["button"], diff: DIFF_054 });
  assert.equal(s.slug, "button");
  assert.equal(s.kind, "pattern");
  assert.equal(s.parentSlug, null);
  assert.equal(s.from, "live-controls-button");
  assert.equal(s.note, "Gained a subtle gray background.");
  assert.equal(s.changeType, "color");
  assert.match(s.codeSnippet ?? "", /bg-ink\/5/);
});

test("without a diff to read, an untagged part of a tagged parent still lands on the parent", () => {
  const out: TurnAnalysis = { summary: "x", subjects: [liveControlsButton] };
  const [s] = resolveSubjects(out, new Set(["lab-header"]), known);
  assert.equal(s.slug, "lab-header");
  assert.equal(s.from, "live-controls-button");
  assert.equal(s.kind, "component");
});

test("turn 21456955: the toggle lands on button, the tagged link and the text subject stay", () => {
  const out: TurnAnalysis = {
    summary: "Buttons now use sentence case instead of all caps.",
    subjects: [
      { slug: "back-link", name: "Back link", kind: "component", parentSlug: null, changeType: "layout", note: "Drops all caps and wide letter spacing.", filePath: "app/lab/[mode]/[motion]/[palette]/page.tsx", codeSnippet: "className=...", textContent: null },
      { slug: "toggle-button", name: "Toggle button", kind: "component", parentSlug: null, changeType: "layout", note: "Drops all caps and wide letter spacing.", filePath: "app/controls/page.tsx", codeSnippet: "className={`border border-ink px-2 py-1 text-[11px] normal-case tracking-normal ${", textContent: null },
      { slug: "live-controls-label", name: "Live controls label", kind: "text", parentSlug: "lab-header", changeType: "copy", note: "Now sentence case, no longer all caps.", filePath: "app/page.tsx", codeSnippet: "Live controls", textContent: "Live controls" },
    ],
  };
  const k = new Map([...known, ["back-link", { slug: "back-link", kind: "component", parentId: null, id: "b" }]]);
  const resolved = resolveSubjects(out, new Set(["back-link"]), k, { patternSlugs: ["button"], diff: DIFF_214 });
  assert.deepEqual(resolved.map((s) => [s.slug, s.kind, s.from]), [["back-link", "component", null], ["button", "pattern", "toggle-button"], ["live-controls-label", "text", null]]);
});

test("an untagged component with no tagged parent and no primitive in the diff comes back unchanged for the caller to record", () => {
  const out: TurnAnalysis = { summary: "x", subjects: [{ slug: "widget", name: "Widget", kind: "component", parentSlug: "nowhere", changeType: "feature", note: null, filePath: null, codeSnippet: null, textContent: null }] };
  const [s] = resolveSubjects(out, new Set(), new Map(), { diff: "" });
  assert.equal(s.slug, "widget");
  assert.equal(s.from, null);
});

test("two parts of one parent merge into one subject with both notes", () => {
  const base = { kind: "component" as const, parentSlug: "lab-header", changeType: "color" as const, textContent: null };
  const out: TurnAnalysis = {
    summary: "x",
    subjects: [
      { ...base, slug: "badge", name: "Badge", note: "Gray background.", filePath: "app/page.tsx", codeSnippet: "a" },
      { ...base, slug: "label-chip", name: "Chip", note: "Smaller.", filePath: "app/page.tsx", codeSnippet: "b" },
      { slug: "lab-header", name: "Lab header", kind: "component", parentSlug: null, changeType: "layout", note: "Tighter.", filePath: null, codeSnippet: null, textContent: null },
    ],
  };
  const resolved = resolveSubjects(out, new Set(["lab-header"]), known);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].note, "Gray background.; Smaller.; Tighter.");
  assert.equal(resolved[0].codeSnippet, "a");
});

test("primitiveTouched reads the hunk, not only the added line", () => {
  assert.equal(primitiveTouched(DIFF_214, "app/controls/page.tsx", "toggle-button"), "button");
  assert.equal(primitiveTouched(DIFF_214, "app/page.tsx", "live-controls-link"), "button");
  assert.equal(primitiveTouched("diff --git a/x.tsx b/x.tsx\n--- a/x.tsx\n+++ b/x.tsx\n@@ -1 +1 @@\n-<input type=\"checkbox\" className=\"a\" />\n+<input type=\"checkbox\" className=\"b\" />\n", "x.tsx", "consent"), "checkbox");
  assert.equal(primitiveTouched(DIFF_214, "nope.tsx", "thing"), "button"); // unknown file: every hunk is read
  assert.equal(primitiveTouched("", "app/page.tsx", "toggle-button"), null);
});

test("prune keeps a changed button pattern when the model only named the text, and keeps the text version", () => {
  // Turn 21456955 with pattern capture: the model named the label; the button pattern's pixels changed.
  const versions = [
    { id: "v-button", subjectId: "sb", subjectSlug: "button", kind: "pattern", hasImage: true, filePath: null, status: "none" },
    { id: "v-text", subjectId: "st", subjectSlug: "live-controls-label", kind: "text", hasImage: false, filePath: "app/page.tsx", status: "none" },
    { id: "v-clock", subjectId: "sc", subjectSlug: "clock", kind: "component", hasImage: true, filePath: null, status: "none" },
  ];
  const deleted = planPrune({ claimedSlugs: new Set(["live-controls-label"]), versions, changedPaths: ["app/page.tsx", "app/controls/page.tsx"], diffEmpty: false });
  assert.deepEqual(deleted, ["v-clock"]);
});

test("prune drops an unclaimed pattern only when the diff is empty or touched no UI file", () => {
  const versions = [{ id: "v-button", subjectId: "sb", subjectSlug: "button", kind: "pattern", hasImage: true, filePath: null, status: "none" }];
  assert.deepEqual(planPrune({ claimedSlugs: new Set(), versions, changedPaths: [], diffEmpty: true }), ["v-button"]);
  assert.deepEqual(planPrune({ claimedSlugs: new Set(), versions, changedPaths: ["lib/data.ts"], diffEmpty: false }), ["v-button"]);
  assert.deepEqual(planPrune({ claimedSlugs: new Set(), versions, changedPaths: ["app/page.tsx"], diffEmpty: false }), []);
  assert.deepEqual(planPrune({ claimedSlugs: new Set(["button"]), versions, changedPaths: [], diffEmpty: true }), []);
});
