import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { contentSecurityPolicy } from "../csp.mjs";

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

function cspMeta(html) {
  const metas = [...html.matchAll(/<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/gi)];
  assert.equal(metas.length, 1, "the built file must have exactly one CSP meta tag");
  const content = /\bcontent=(?:"([^"]*)"|'([^']*)')/i.exec(metas[0][0]);
  assert.ok(content, "the CSP meta tag needs a content attribute");
  const directives = new Map();
  for (const part of (content[1] ?? content[2]).split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) directives.set(name, values.join(" "));
  }
  return { tag: metas[0][0], directives, content: content[1] ?? content[2] };
}

const sha256 = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

function inlineBlocks(html, tag) {
  return [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}\\s*>`, "gi"))];
}

test("the built page ships a strict hash-based Content-Security-Policy", () => {
  const html = readFileSync(DIST, "utf8");
  const { tag, directives } = cspMeta(html);

  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  assert.ok(head, "the built file needs a head element");
  assert.ok(head[1].includes(tag), "the CSP meta tag must be inside head");
  const metaAt = html.indexOf(tag);
  assert.ok(metaAt < html.search(/<script\b/i), "the CSP meta tag must come before the first script");
  assert.ok(metaAt < html.search(/<style\b/i), "the CSP meta tag must come before the first style");

  assert.equal(directives.get("default-src"), "'none'");
  assert.equal(directives.get("connect-src"), "'none'");
  assert.equal(directives.get("object-src"), "'none'");
  assert.equal(directives.get("base-uri"), "'none'");
  assert.equal(directives.get("form-action"), "'none'");
  assert.equal(directives.get("img-src"), "data:");
  assert.equal(directives.get("font-src"), "data:");
  for (const ignored of ["frame-ancestors", "sandbox", "report-uri"]) assert.ok(!directives.has(ignored), `${ignored} is ignored in a meta policy`);

  assert.doesNotMatch(html, /<script\b[^>]*\ssrc\s*=/i, "all scripts must be inline so a hash can cover them");
  const scripts = inlineBlocks(html, "script");
  const styles = inlineBlocks(html, "style");
  assert.ok(scripts.length > 0, "the built page needs an inline script");

  const scriptSources = (directives.get("script-src") ?? "").split(/\s+/);
  for (const source of scriptSources) assert.match(source, /^'sha256-[A-Za-z0-9+/]+=*'$/, `script-src must use only hashes, got ${source}`);
  assert.deepEqual([...scriptSources].sort(), scripts.map((m) => sha256(m[2])).sort(), "script-src hashes must match every inline script");

  const styleSources = (directives.get("style-src") ?? "").split(/\s+/);
  for (const source of styleSources) assert.match(source, /^'sha256-[A-Za-z0-9+/]+=*'$/, `style-src must use only hashes, got ${source}`);
  assert.deepEqual([...styleSources].sort(), styles.map((m) => sha256(m[2])).sort(), "style-src hashes must match every inline style");

  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "").replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");
  assert.doesNotMatch(markup, /[\s/]style\s*=/i, "style attributes are not covered by a hash policy");
  assert.doesNotMatch(markup, /[\s/]on[a-z]+\s*=/i, "inline event handlers are not covered by a hash policy");
});

test("the CSP helper is idempotent and refuses markup that hashes cannot cover", () => {
  const sample = "<!doctype html><html><head><title>t</title></head><body><script>console.log(1)</script><style>body{color:red}</style></body></html>";
  const once = contentSecurityPolicy(sample);
  assert.match(once, /<head>\s*<meta http-equiv="Content-Security-Policy" content="[^"]+">/);
  assert.equal(contentSecurityPolicy(once), once, "running the helper twice must not change the HTML");
  for (const bad of ['<body style="color:red">', '<body/style="color:red">', '<body onclick="x()">', '<svg/onload="x()">']) {
    assert.throws(() => contentSecurityPolicy(sample.replace("<body>", bad)), /style attribute|event handler/, bad);
  }
  assert.throws(() => contentSecurityPolicy(sample.replace("<title>t</title>", "<title>t</title>\r")), /CR characters/);
  assert.throws(() => contentSecurityPolicy("<!doctype html><html><head></head><body>no script</body></html>"), /no inline script/);
  assert.throws(() => contentSecurityPolicy("<script>console.log(1)</script>"), /no <head>/);
});
