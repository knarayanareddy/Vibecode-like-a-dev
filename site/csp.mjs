// Build helper: add a hash-based Content-Security-Policy to the single-file build.
// Only inline blocks are hashed. Markup that a hash cannot cover makes the build fail.
import { createHash } from "node:crypto";

const CSP_META = /\s*<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i;

const sha256 = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

function inlineScripts(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter((match) => !/(?:^|\s)src\s*=/i.test(match[1]))
    .map((match) => match[2]);
}

function inlineStyles(html) {
  return [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((match) => match[1]);
}

/**
 * Returns the HTML with a Content-Security-Policy meta tag as the first element
 * in <head>. The policy allows only the exact inline scripts and styles in the
 * document, data: images and fonts, and no network connections. Running it
 * again on its own output returns the same HTML.
 */
export function contentSecurityPolicy(html) {
  const out = html.replace(CSP_META, "");
  const scripts = inlineScripts(out);
  const styles = inlineStyles(out);
  if (!scripts.length) throw new Error("CSP: the built HTML has no inline script to hash");

  // Hashes cover element content only. Attributes such as onclick or style
  // cannot be hashed, so refuse them instead of weakening the policy.
  // Browsers normalize CR and CRLF to LF, so a CR would make the hash wrong.
  if (out.includes("\r")) throw new Error("CSP: the built HTML contains CR characters");
  // Hashes cover element content only. Attributes such as onclick or style
  // cannot be hashed, so refuse them instead of weakening the policy. A slash
  // or whitespace can separate attributes in HTML.
  const markup = out
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");
  if (/[\s/]style\s*=/i.test(markup)) throw new Error("CSP: an inline style attribute cannot be covered by a hash");
  if (/[\s/]on[a-z]+\s*=/i.test(markup)) throw new Error("CSP: an inline event handler cannot be covered by a hash");
  if (!/<head\b[^>]*>/i.test(out)) throw new Error("CSP: the built HTML has no <head>");

  const directives = [
    "default-src 'none'",
    `script-src ${scripts.map(sha256).join(" ")}`,
    `style-src ${styles.length ? styles.map(sha256).join(" ") : "'none'"}`,
    "img-src data:",
    "font-src data:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ];
  const meta = `<meta http-equiv="Content-Security-Policy" content="${directives.join("; ")}">`;
  return out.replace(/<head\b[^>]*>/i, (tag) => `${tag}\n    ${meta}`);
}
