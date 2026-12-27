import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(SITE, "..");
const DIST = path.join(SITE, "dist", "index.html");

function kitPaths(dir = path.join(ROOT, "kit"), prefix = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? kitPaths(path.join(dir, entry.name), rel) : [rel];
  });
}

test("the build is one self-contained HTML file with no network asset loads", () => {
  assert.ok(existsSync(DIST), "run `npm run build` before `npm test`");
  const html = readFileSync(DIST, "utf8");
  assert.match(html, /<html[\s>]/i);
  assert.doesNotMatch(html, /<(?:script|link|img|iframe)[^>]+(?:src|href)=["']https?:\/\//i);
  assert.doesNotMatch(html, /url\(["']?https?:\/\//i);
});

test("the build embeds every file in kit/ and no removed upgrade copy", () => {
  const html = readFileSync(DIST, "utf8");
  const files = kitPaths();
  assert.ok(files.includes(".github/workflows/spec.yml"), "hidden kit files must be included");
  for (const rel of files) assert.ok(html.includes(rel), `${rel} is missing from the built site`);
  for (const stale of ["Repository upgrade", "upstream/"]) assert.ok(!html.includes(stale), `stale copy in build: ${stale}`);
});
