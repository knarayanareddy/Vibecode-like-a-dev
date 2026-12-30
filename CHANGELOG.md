# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) principles. Releases are also published through GitHub releases and tags.

## [Unreleased]
### Security
- Spec designer commands (`commands.install`, `commands.test`) now run without a shell: they are split into a program and arguments, and shell syntax (operators, pipes, redirection, substitutions, `NAME=value` prefixes) is rejected. On Windows, `npm`/`npx` run through Node directly instead of a `.cmd` shim.
- Kit approval fingerprints now use SHA-256 instead of a 53-bit hash. Approvals written by earlier v3 kits show as "changed after the owner approved" and need `approve` again. Fingerprints detect edits but are not signatures or proof of identity; the kit docs now say so.
- The checker website build ships a hash-based Content-Security-Policy: only the built inline script and style can run, and the page cannot load code or send data over the network. The build fails if a style attribute or inline event handler appears.
- MCP and Runtime API profile answers are confined to `profile.json`/`profile.draft.json` under the project root (no absolute paths, `..`, symlinks or `.vld/`), restricted to known question fields (closing a prototype-pollution path), never echo parse-error content, and the Runtime API needs a dated waiver to lower a risk flag. Sign-off reads use own-property checks.
- GitHub merge gates count only `OWNER`/`MEMBER`/`COLLABORATOR` approvals, use each reviewer's latest decisive review and block on an outstanding change request, refuse merge-enabled plans with no required checks, and accept app-pinned `{ name, appId|appSlug }` required checks.
- `vld workflow complete` requires `--actor` for approval steps, records the actor, and refuses self-approval by the agent-handoff actor or an agent-looking identity.
- The model client refuses to send an API key over non-loopback plain `http://`.
- **Sandbox escape (critical):** host Git on agent-written worktrees no longer follows the worktree's `.git` link. An agent could repoint it at its own config (`core.fsmonitor`) and run commands on the host during `vld build`. The Git directory now comes from the host worktree registry, exec-capable settings are overridden, and a rewritten link fails `WORKTREE_GIT_TAMPERED`.
- `node-permission` refuses runs that allow child processes (children do not inherit `--permission`); `linux-ns` now runs in its own PID namespace with its own `/proc` (no host argv leaks or signals; timeouts reap `setsid` descendants); the network-deny preload covers `new dgram.Socket` and every `dns`/`dns.promises` `Resolver` query.
- Receipt tree digests ignore host-owned names only at the workspace root, hash the root `.git` link and symlink targets. Receipts are documented as digests, not signatures.
- Evidence ledger: exclusive lock around verify+append (concurrent appends lost entries and broke the chain), atomic writes, and a head checkpoint so truncation and deletion fail `vld evidence verify`.

### Added

- Kit selftest now runs in the portable CI smoke lane on macOS and Windows. The Windows-only end-to-end tests run real `npm --version` and `npx --version` through Node and check that a `.cmd` command is refused.
- `kit/` version 3: one `spec.json` with all documents rendered from it, a committed single-file prompt, discipline and data cross-checks, proof per finished slice with a release mode, and CI that needs no editing. Breaking: version 2 specs must be converted.
- Checker website under `site/`: browser-based check, approval, document preview and starter-kit download using the same engine as the kit, with a CI typecheck, build and test job.
- Intake: everyday health wording (children's allergies, insulin tracking) is now surfaced as personal and regulated data.
- **Live-benchmark honesty, gating and economics (roadmap 5.1).** The outcome harness
  now refuses to spend model API money by accident: `--dry-run` prints a zero-cost
  plan (tasks x arms x repeat, ~prompt tokens), the openai/anthropic/command runners
  require `--confirm-live`, and `--max-cost-usd` bounds cumulative spend — hitting the
  cap stops the run and returns honestly labeled partial results (`budget-exhausted`
  finding, `runConfig.budgetExhausted`). `--repeat N` runs each cell N times with
  per-run records (`runIndex`) so variance is visible. Every report embeds a
  `runConfig` block (provider, model, temperature 0, maxTokens 4096, repeat, cost and
  token totals) and an `honesty` block stating exactly what live results do and do
  not prove (single-shot JSON file-edit completions scored by hidden oracles — not a
  ranking of interactive agent products). `summarizeArm` adds `totalCostUsd`,
  `meanCostUsd` and `totalAgentTokens`. The `live-agent-benchmark` workflow takes
  `repeat` and `max_cost_usd` inputs and records them in run provenance. New fixture
  tests cover the gates, cost aggregation and the budget cap through the shared
  model-client `command` provider (zero network). Docs: BENCHMARK-REPORT §3 rewritten
  with the gate sequence and the do/do-not-prove contract; README caveat extended.
- **Provenance and cost ledger (roadmap 4.3):** every delivery candidate carries a verifiable provenance block — model id, prompt hash over the run's model requests (recomputable from the recorded request digests), tool-call transcript digest and token usage/cost — surfaced in the build report, the agent-run receipts, the runtime candidate record and each model-produced evidence entry. The frozen mission budget now bounds every model run (an overrun aborts the mission before any candidate exists), the Studio gains a "Cost & provenance" panel with per-run totals and over-budget alerts, and `vld evidence export --format markdown` renders the hash-chained audit report.
- **Safe-by-default forge delivery (roadmap 4.2):** governed `runtime forge execute` publishes **draft** pull requests unless `--ready` is passed and draft PRs can never merge (remote draft state is re-checked before the merge endpoint); the PR body gains `Sandbox receipts:` and `Evidence export:` sections; publishing is refused outright when the hash-chained evidence ledger fails verification (`FORGE_EVIDENCE_CHAIN_INVALID`) or an escalation packet (rigor tier >= 2 or money/regulated/destructiveWrites) lacks a human sign-off recorded on the independent review (`FORGE_HUMAN_SIGNOFF_REQUIRED`); the merge gate requires the `spec` status check by default.
- **Multi-turn mission planner & context assembly (extra, beyond the roadmap):** `vld mission plan` turns a verified packet into a mission definition through a bounded plan → validate → critique → refine model session (`factory/agents/planner.mjs`) whose every turn is gated by Core's `validateMissionDefinition` plus a full-coverage rule (each packet requirement assigned exactly once, repair turn on defects, fail-closed after `--max-turns`). `factory/lib/context.mjs` assembles the deterministic, digest-pinned, character-bounded packet context (project, requirements, product rules, gates, rule-lint, tier scope) with per-work-package slice bundles and explicit truncation reports. Keyless runs fall back to the deterministic `planMissionDefinitionFromPacket` output byte-identically; `--cassette-mode record|replay` gives the session the same record/replay parity as intake and review.

### Fixed

- **Enforcement bypasses.** `vld drift check` sees deleted and renamed test files (`+++ /dev/null`), counts assertions per requirement across the whole diff, compares `spec.json` with the base ref (removed requirements, `verify` downgrades and `anchors.exclude` growth block), and reports an unavailable diff as a blocking finding instead of passing. Assertion detection ignores comments, strings, bare `should` and bare comparisons; one skip vocabulary (`{ skip }`, `.skipIf`, `pytest.mark.skipif/xfail`, `@unittest.skip*`, `@Disabled`, …) is shared by spec-check, `vld verify` and review. Report proof no longer accepts a test merely named after the requirement or an ambiguous same-named test in another file. `anchors.exclude` suppressions are counted (rule 12). `enforcement/gates.mjs` exits 2 on a missing or corrupt `spec.json`. JUnit reports without a `file` attribute no longer invent paths. `--lean` packets verify and export.
- **CLI journey.** The profile written by non-interactive `vld init` is accepted by `plan`/`compile`; malformed profile JSON exits 2 without a stack trace; `vld <cmd> --help`, `vld help <cmd>` and `vld version` work; `vld verify` on a non-packet exits 2 cleanly; `spec-check.mjs --json` prints only JSON.
- **Runtime.** `vld build` enforces the packet's gates by default (`--no-gates` opts out); SIGINT/SIGTERM cancel the agent and leave the package blocked rather than orphaned. The implementer's prompt and tool output are host-independent (`node-22`, `nodejs`, `node.exe`), so recorded cassettes replay on every distribution.
- **Adoption.** `vld adopt` no longer claims `production` from test tooling alone; real test files are required.
- **Requirement ids are permanent (rule 16).** Retired ids, numeric and `REQ-C`, are recorded in `spec.json` (`retiredRequirementIds`) and never reissued; previously an id was free again two recompiles after its requirement dropped out. A returning requirement regains its own id.
- **Packets are path-independent (rule 1).** Inside a repository, `project.profile` and `packetDir` are recorded relative to the repository root, so packet bytes no longer depend on the working directory or an absolute path.
- **Provenance is honest (rule 9).** `vld init --interactive` records provenance only for questions it asked (production profiles are asked every remaining risk question); `vld migrate` lists the production fields that need answers instead of writing inferred `false` values.
- **Stack-appropriate enforcement assets.** The TypeScript contract-test starter ships only to TypeScript/JavaScript packets.
- **Catalog trust.** Refresh refuses an older signed index, or a changed index at the same version (`CATALOG_ROLLBACK`); a trust root may not list one public key under two ids.
- **Repaired candidates** must match the tree their last sandboxed repair attempt left (`SANDBOX_RECEIPT_MISMATCH`).
- **Release & packaging.** Test suites are no longer shipped in the npm package; `release.yml` checks tag, version and CHANGELOG before the long gate, and fails loudly when `NPM_TOKEN` is missing instead of creating a release without a publish; `minimum-node` gates merges; broken archive links fixed; GUIDE examples match the CLI.

## [0.21.0] - 2026-11-16

### Added

- **Dev environment & sandbox baseline (roadmap P0.1 & P0.2):** reproducible `.devcontainer` + `scripts/bootstrap.sh` (warning when Node sits under `/tmp` or `$HOME`), cross-platform sandbox preflight and conformance (`factory/lib/sandbox/*`, `vld doctor`), and CI-security invariants (40-character SHA-pinned actions, `contents: read`, `timeout-minutes`) in `.github/workflows/ci.yml`.
- **Per-test anchor scoping (roadmap P0.3):** table-driven `resolveAnchorScope` / `detectTestLanguage` pinning each `@req` to its own test body across 10 placements × 4 languages (40-case matrix) with an exact misplaced-anchor placement message.
- **Risk-aware assisted intake (roadmap P1.1–P1.5 & P3.1):** deterministic risk-hint scanner (`factory/risk-hints.json`, `examples/risk-corpus.json`, `scripts/eval-risk-scanner.mjs` — 0.965 recall / 0.969 precision), CCPA overlay (10 shipped regulatory regimes), profile inference + rule-lint (contradiction and latency-window pairs), ≤7-question assisted intake (ADR 0013) with hallucinated-quote rejection and scanner-vs-model `needs-human` disagreements, dependent-question unlocking over MCP and the Studio Runtime API (`get_questions`/`answer` with `provenance: user | waived`), provider-agnostic `createModelClient` (anthropic / openai / openai-compatible / direct-argv command; 429 `Retry-After` backoff, cassette record & replay, token/cost budgets, secret redaction), runtime contracts + runtime server question APIs, and labelled routing/rule eval suites.
- **Executed verification (roadmap P2.1–P2.5):** machine-readable test-report parsers (Node TAP, Vitest/Jest JSON, JUnit XML, Go `-json` NDJSON) with requirement-to-execution mapping (`vld verify --run`, `--report`, `--require-report`), zero-dependency `@vld/analysis` AST non-tautology & subject-coupling checker for JS/TS, Python, Go and Rust (rejecting Adversarial Test F tautologies, reflexive comparisons and swallowed assertions), sandboxed test and mutation runners, executed `G0-RUN` / `G0-CHECK` / `G0-SMOKE` gates with `--static-only` and `--require-executed`, tier-2 `G2-MUTATION` gate (≥60% kill floor; ≥75% at tier 3) parsing Stryker, Gremlins and cargo-mutants reports with dated waivers, the honest verdict hierarchy (`anchored-only` → `static-asserted` → `executed-passed` → `executed-verified` → `mutation-verified`), SHA-pinned `vld ci init` workflows that run tests for execution proof and require the report, and `enforcement/summary.mjs` tables distinguishing `PASS-EXECUTED` from `PASS-STATIC` / `SKIPPED-UNAVAILABLE` / `WAIVED`.
- **Studio assisted-intake Q&A panel:** `vld runtime serve`'s Studio dashboard renders pending profile questions and records answers or dated waivers through the authenticated Runtime API (`provenance: user`), refreshing dependent questions after each answer.
- **CHANGELOG discipline:** this file now records every release surface change.

### Changed

- `vld verify` and packet `spec-check.mjs` never call anchors "verified": a static anchor pass reports `static-asserted` (or `anchored-only`) with an explicit hint to run `--run` or `--report` for execution proof, and `done` without a passing test in the report is an error naming the failed, skipped or unrun test.
- Outcome-harness live model runners (`--runner openai|anthropic`) route through the shared `createModelClient` (bounded retries, secret redaction, optional `VLD_MODEL_CASSETTE_DIR` cassette replay) instead of hand-rolled fetch calls, and report token/cost telemetry per arm.

## [0.20.0] - 2026-11-16

### Added

- **Polyglot compiler & 10 stack profiles (`factory/stacks/*.json`):** first-class support for TypeScript, JavaScript, Python, Go, Rust, Java, Kotlin, C#/.NET, Ruby, and PHP, including multi-service `constraints.stack` maps, polyglot `vld adopt`, stack-native `@req` anchor & import verification in `spec-check.mjs`, and custom `--packet-dir` packet placement.
- **Compiler expressiveness & regulatory depth (Phase 1):** first-class custom business rules (`profile.rules[]` -> `REQ-C01…` EARS obligations + `eval-rules.mjs` at 96.1% F1), deterministic undeclared-risk & regulatory-regime hints (`factory/risk-hints.json`), expanded domain vocabulary scoring, `agent.autonomy-limits` primitive (`G2-AUTONOMY`), and 5 new regulatory overlays (`coppa`, `ferpa`, `sox`, `dora`, `eu-ai-act` — 9 total with `gdpr`, `hipaa`, `pci-dss`, `soc2`).
- **Sandboxed execution engine & autonomous `vld build` (ADR 0011, Phase 2):** zero-dependency 5-backend confinement (`oci` with `seccomp-default.json`, `bwrap`, `linux-ns`, `darwin-seatbelt`, `node-permission`), 8-probe live conformance suite (`vld sandbox probe|conformance`), v2 `sandboxed-cli` and stdio `sandboxed-acp` adapters with SHA-256 execution receipts, receipt- and resource-claim-gated delivery verification, secret-redacted bounded self-repair (`factory/lib/repair.mjs`), `vld mission rebase`, and end-to-end `vld build`.
- **Team governance, forge execution, drift & hash-chained evidence (ADR 0012, Phase 3):** session-isolated 6-category independent review protocol (`vld review`, Studio `approve`/`queue` actions), opt-in governed GitHub v1 execute mode (`vld runtime forge execute`), continuous spec-drift detector & workflow generator (`vld drift`), 10-stack `G3-MUTATION` & `semantic-oracles.json`, SHA-256 hash-chained `.vld/evidence/evidence.jsonl` (`vld evidence`), and disabled-by-default local anonymous telemetry (`vld telemetry`).
- **Benchmarks, case studies, DX & supply chain (Phase 0.1/0.4 & Phase 4):** 18-idea stress corpus with oracle parity and double-compile byte identity, 34-task outcome harness with Wilson 95% confidence intervals and split structural/behavioral reporting, 3 polyglot production case studies (`examples/case-studies/`), VitePress docs structure, concise metric-verified `README.md`, `vld doctor`, `vld init --interactive`, `vld migrate`, CycloneDX 1.5 SBOM (`sbom.cdx.json`), and SHA-pinned OIDC `release.yml`.

### Security

- Enforced credential/env scrubbing, symlink traversal blocking, network egress denial, and cryptographic workspace receipt verification across sandboxed agent and verifier executions.
- Added tamper-evident SHA-256 hash chaining and automatic secret redaction for audit records, plus explicit memory-only token handling for GitHub v1 execute mode.

### Upgrade notes

- Requires Node.js 22 or newer (`.nvmrc` pinned to `22`). Run `vld migrate` in existing VLD repositories to upgrade legacy profiles, v1 runtime policies, and compiled packets to `v0.20.0` with automatic `.bak` backups, then run `vld doctor`.

## [0.19.0]

### Added

- Optional local Runtime, Studio, signed catalog, GitHub v1 plan, typed workflow, MCP, and evaluation capabilities around the deterministic compiler.

### Security

- Hardened Runtime loopback/API contracts, generated packet guards, managed writes, catalog verification, provider identity checks, and portable validation coverage.

### Upgrade notes

- Node.js 22 or newer remains required. Run `npm run check` after upgrading; generated packets are part of the reviewable source contract.

## Earlier releases

See Git tags prior to `v0.19.0` for earlier milestone history.
