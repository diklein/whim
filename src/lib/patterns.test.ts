import assert from "node:assert/strict";
import { test } from "node:test";
import { compositeHash, planPatternVersions } from "./patterns";

const button = (hashes: string[]) => ({ slug: "button", instances: hashes.map((hash) => ({ hash })) });

test("two pages with the same button renders produce no new version", () => {
  const first = compositeHash(["aaa", "bbb"]);
  const known = new Map([["button", new Set([first])]]);
  // The same two renders seen again, on two pages (duplicates across pages collapse).
  assert.deepEqual(planPatternVersions([button(["aaa", "bbb", "aaa", "bbb"])], known), []);
});

test("one button changing produces exactly one new button version", () => {
  const known = new Map([["button", new Set([compositeHash(["aaa", "bbb"])])]]);
  const plan = planPatternVersions([button(["aaa", "ccc"])], known);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].slug, "button");
  assert.equal(plan[0].hash, compositeHash(["aaa", "ccc"]));
});

test("a pattern that returns to an earlier state is not news; unknown slugs are ignored", () => {
  const earlier = compositeHash(["aaa"]);
  const known = new Map([["button", new Set([earlier, compositeHash(["zzz"])])]]);
  assert.deepEqual(planPatternVersions([button(["aaa"]), { slug: "sidebar", instances: [{ hash: "q" }] }], known), []);
});
