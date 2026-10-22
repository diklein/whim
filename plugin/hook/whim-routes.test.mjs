import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveDynamic, routesFromPaths } from "./whim-routes.mjs";

test("app/controls/page.tsx maps to /controls on the configured origin", () => {
  const r = routesFromPaths(["app/controls/page.tsx", "lib/x.ts"], ["http://localhost:3010"]);
  assert.deepEqual([r.urls, r.notes, r.dynamic], [["http://localhost:3010/controls"], [], []]);
});

test("a dynamic route is skipped with a note naming the file and the URL it would need", () => {
  const r = routesFromPaths(["app/lab/[mode]/[motion]/[palette]/page.tsx"], ["http://localhost:3010"]);
  assert.deepEqual(r.urls, []);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /app\/lab\/\[mode\]\/\[motion\]\/\[palette\]\/page\.tsx/);
  assert.match(r.notes[0], /http:\/\/localhost:3010\/lab\/<mode>\/<motion>\/<palette>/);
  assert.equal(r.dynamic.length, 1);
});

test("a dynamic route resolves from a link seen on a captured page, else keeps its note", () => {
  const { dynamic } = routesFromPaths(["app/lab/[mode]/[motion]/[palette]/page.tsx", "app/post/[id]/page.tsx"], ["http://localhost:3010"]);
  const r = resolveDynamic(dynamic, ["http://localhost:3010/controls", "http://localhost:3010/lab/subway/static/full", "http://localhost:3010/lab/bold/drift/red", "https://other.example/post/1"]);
  assert.deepEqual(r.urls, ["http://localhost:3010/lab/subway/static/full"]);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /app\/post\/\[id\]\/page\.tsx/);
});

test("a dynamic route uses a configured URL that fits it", () => {
  const r = routesFromPaths(["app/lab/[mode]/[motion]/[palette]/page.tsx"], ["http://localhost:3010", "http://localhost:3010/lab/dark/still/warm"]);
  assert.deepEqual([r.urls, r.notes, r.dynamic], [["http://localhost:3010/lab/dark/still/warm"], [], []]);
});

test("the root page, already configured, adds nothing; groups and src/app are transparent", () => {
  assert.deepEqual(routesFromPaths(["app/page.tsx"], ["http://localhost:3010"]).urls, []);
  assert.deepEqual(routesFromPaths(["src/app/(marketing)/pricing/page.tsx", "app/@modal/x/page.tsx"], ["http://localhost:3000/"]).urls, ["http://localhost:3000/pricing", "http://localhost:3000/x"]);
  assert.deepEqual(routesFromPaths(["app/_private/page.tsx"], []).urls, []);
});

test("pages router files map too, api and _app excluded", () => {
  assert.deepEqual(routesFromPaths(["pages/about.tsx", "pages/api/x.ts", "pages/_app.tsx", "pages/index.tsx"], []).urls, ["http://localhost:3000/about", "http://localhost:3000"]);
});
