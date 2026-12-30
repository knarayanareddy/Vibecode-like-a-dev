# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.21.x` | Yes (active security fixes) |
| `< 0.21.0` | Upgrade via `vld migrate` |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for suspected security vulnerabilities.

1. Use [GitHub Private Vulnerability Reporting](https://github.com/knarayanareddy/Vibecode-like-a-dev/security/advisories/new) on `knarayanareddy/Vibecode-like-a-dev`.
2. Include the `vld --version` output, operating system, Node.js version, sandbox backend (`vld sandbox probe`), and a minimal reproduction.
3. Initial triage response target: **72 hours**. Fix and coordinated advisory target: **14 days** for high/critical findings.

## Security Architecture & Boundaries

- **Zero runtime dependencies:** VLD ships zero npm `dependencies` and emits a verifiable CycloneDX 1.5 SBOM (`sbom.cdx.json`, checked via `node scripts/generate-sbom.mjs --check`).
- **Compiler vs Runtime separation:** the deterministic compiler never imports or spawns agent/runtime processes (enforced in CI by `factory/test/core-boundary.test.mjs`).
- **Layered execution confinement (ADR 0011):** `sandboxed-cli`, `sandboxed-acp`, and `vld build` execute untrusted agents under `oci` (rootless Podman/Docker + `seccomp-default.json`), `bwrap`, `linux-ns` (user+net+mount namespaces), `darwin-seatbelt`, or `node-permission`, scrubbing host credentials and binding SHA-256 execution receipts. Pass `--require-os` to fail closed when no OS-level backend is present; legacy `local-cli` remains unconfined.
- **Studio & Runtime API:** binds strictly to loopback (`127.0.0.1`/`::1`), requires per-session bearer tokens, enforces nonce-based CSP, and never renders untrusted strings with `innerHTML`. Requests whose `Host` header is not the bound loopback address or `localhost` on the bound port are refused with 421 (DNS-rebinding defense); CORS allows only the server's own Studio origin (`http://127.0.0.1:PORT`/`http://localhost:PORT`) plus explicitly configured loopback origins. Event streams (`/v1/runtime/stream`) are capped at 16 concurrent globally and 4 per identity (429 `RUNTIME_STREAM_LIMIT` beyond that) and end after 30 minutes; the Studio reconnects with `?after=`.
- **Governed GitHub delivery & audit (ADR 0012):** pins outbound API calls to `https://api.github.com`, keeps tokens in memory only, verifies commit SHA identity before PR comment or merge, scrubs secret patterns from `.vld/evidence/evidence.jsonl`, and keeps telemetry disabled by default.
- **Profile answers (MCP `get_questions`/`answer`, Runtime API `get_questions`/`answer`):** profile paths resolve relative to the server's project root (the MCP server's cwd at start). Absolute paths, `..`, symlinks, anything under `.vld/`, and any file not named `profile.json` or `profile.draft.json` are refused; parse errors never echo file content; writes are atomic. Only known question fields are answerable (no `__proto__`/`constructor`/`prototype` segments), and the Runtime API lowers a recorded risk flag to false only through a dated waiver (reason + `YYYY-MM-DD` expiry).
- **Workflow approvals (AGENTS.md rule 19):** `vld workflow complete` on an approval step requires `--actor`, records the actor on every manual step, and refuses an agent-looking identity or the identity that completed an agent handoff the approval depends on.
- **Kit approval fingerprints:** `spec-designer` approval stores per-item SHA-256 fingerprints of the spec to detect edits after approval. They are integrity checks, not signatures or proof of identity; anyone with file write access can approve again, so review changes to `specs/spec.json`.
- **Model API keys:** the model client refuses to send an API key to a base URL that is neither `https` nor loopback.
