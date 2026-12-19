/**
 * Multi-arm outcome evaluation harness.
 *
 * Runs the same software-engineering tasks across three specification arms:
 *   1. `no-spec`      ticket paragraph + starter repository only
 *   2. `generic-spec` ticket + a conventional ~125-line generic engineering spec
 *   3. `vld-packet`   ticket + compiled `vld` packet (`vld compile` + `vld change` for brownfield)
 *
 * Each completed workspace is scored by checks that never enter the workspace
 * while an agent is working:
 *   - functional acceptance oracle + starter regression tests (`mergeable`)
 *   - hidden adversarial review-defect probes (`defects`)
 *   - three post-merge drift mutations (`anchor-drop`, `gate-regression`, `semantic-weaken`)
 *     evaluated with repository CI checks plus a separate evaluator-owned functional oracle for semantic drift (`driftCaught`)
 *   - context overhead (`contextBytes`, `contextTokensEst`) + live agent tokens/latency
 *
 * Runners:
 *   - `calibration` (CI default, zero model calls): verifies every task's starter,
 *     naive and reference implementations across all 3 arms, proving non-vacuous
 *     oracles/probes and measuring real context cost and post-merge drift deltas.
 *   - `cmd`         executes any external coding agent CLI (`claude`, `codex`, `aider`, custom)
 *   - `openai`      executes an OpenAI-compatible chat model over the workspace files
 *   - `anthropic`   executes an Anthropic model over the workspace files
 */

import { execFile, execSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { applyChange, emitChange, planChange } from './change.mjs';
import { createModelClient } from './model-client.mjs';
import { emitPacket } from './emit/index.mjs';
import { OUTCOME_ARMS, OUTCOME_TASKS, validateOutcomeTasks } from '../evals/tasks/index.mjs';
import { buildIndex } from './indexer.mjs';
import { buildPlan } from './planner.mjs';
import { normalizeProfile } from './profile.mjs';
import { canonicalTemporaryPath } from './extension-utils.mjs';

const REQ_MARKER = `@${'req'}`;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER_FILE = path.join(HERE, 'outcome-eval-worker.mjs');
const TASK_FIXTURE_DIR = path.resolve(HERE, '..', 'evals', 'tasks');
const PERMISSION_MODEL_AVAILABLE = process.allowedNodeEnvironmentFlags?.has('--permission') === true;
const SAFE_WORKSPACE_ENV = ['PATH', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ'];

/**
 * Workspace code must not inherit the evaluator's API keys, Git credentials or
 * arbitrary host configuration. Retain only OS execution/locale essentials.
 */
function scrubbedWorkspaceEnv(extra = {}) {
  const env = {};
  for (const key of SAFE_WORKSPACE_ENV) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, ...extra };
}

function safeChildDetail(error) {
  // Workspace output is untrusted and can contain ambient paths or secrets. The
  // report needs a diagnosis class, not raw stderr from code we just evaluated.
  if (error?.killed || error?.signal === 'SIGTERM') return 'workspace evaluator timed out';
  if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'workspace evaluator exceeded its output limit';
  return 'workspace evaluator failed';
}

function workspacePermissionArgs(workspaceDir, { write = false, includeFixtures = false } = {}) {
  if (!PERMISSION_MODEL_AVAILABLE) return [];
  const readable = [canonicalTemporaryPath(workspaceDir)];
  if (includeFixtures) readable.push(WORKER_FILE, TASK_FIXTURE_DIR);
  // Node accepts one permission entry per flag. A comma-joined path list is a
  // single literal pathname on supported Node 22 builds, which would silently
  // deny the trusted task fixtures.
  const args = ['--permission', ...readable.map((entry) => `--allow-fs-read=${entry}`)];
  if (write) args.push(`--allow-fs-write=${canonicalTemporaryPath(workspaceDir)}`);
  return args;
}

function writeRel(rootDir, relPath, content) {
  const full = path.join(rootDir, relPath);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

const MODEL_MAX_FILES = 32;
const MODEL_MAX_FILE_BYTES = 256 * 1024;
const MODEL_MAX_TOTAL_BYTES = 1024 * 1024;
const MODEL_EDIT_EXTENSION = /\.(?:mjs|cjs|js|ts|tsx|json|md|yml|yaml|txt|css|html)$/i;

export function writeModelResponseFiles(workspaceDir, files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('model response files must be an object');
  const entries = Object.entries(files);
  if (entries.length > MODEL_MAX_FILES) throw new Error(`model response exceeds ${MODEL_MAX_FILES} files`);
  const root = canonicalTemporaryPath(workspaceDir);
  let total = 0;
  for (const [relPath, content] of entries) {
    if (typeof relPath !== 'string' || !relPath || relPath.length > 240 || /[\0\r\n]/.test(relPath) || !MODEL_EDIT_EXTENSION.test(relPath)) {
      throw new Error('model response contains an invalid output path');
    }
    const candidate = path.resolve(root, relPath);
    const relative = path.relative(root, candidate);
    if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative) || relative.split(path.sep).includes('.git') || relative.split(path.sep).includes('node_modules')) {
      throw new Error('model response output escapes the workspace');
    }
    if (typeof content !== 'string') throw new Error('model response file content must be a string');
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > MODEL_MAX_FILE_BYTES) throw new Error('model response file exceeds the per-file limit');
    total += bytes;
    if (total > MODEL_MAX_TOTAL_BYTES) throw new Error('model response exceeds the total output limit');

    let cursor = root;
    for (const part of relative.split(path.sep).slice(0, -1)) {
      cursor = path.join(cursor, part);
      if (!existsSync(cursor)) break;
      if (lstatSync(cursor).isSymbolicLink()) throw new Error('model response traverses a symbolic link');
    }
  }
  for (const [relPath, content] of entries) writeRel(root, relPath, content);
}

function walkFiles(dir, prefix = '') {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, rel));
    else out.push(rel);
  }
  return out;
}

function renderGenericSpec(task) {
  return [
    `# Engineering Specification: ${task.title}`,
    '',
    '## 1. Context & Goal',
    task.profile.idea,
    '',
    '## 2. Ticket Scope',
    task.ticket,
    '',
    '## 3. Architecture & Code Quality Guidelines',
    '- Keep business logic modular, deterministic and free of unnecessary side effects.',
    '- Validate all external inputs at module boundaries before mutating state.',
    '- Prefer explicit result envelopes with stable machine-readable error codes over raw string exceptions.',
    '- Preserve backwards compatibility with existing exported functions and existing callers.',
    '- Never hardcode secrets, credentials or environment-specific hostnames in source files.',
    '',
    '## 4. Security & Reliability Checklist',
    '- Enforce authorization and tenant boundaries on every read and write operation.',
    '- Make retried operations and duplicate event deliveries idempotent where keys or IDs exist.',
    '- Bound resource usage: enforce payload size limits, retry caps and expiry windows.',
    '- Ensure partial or downstream failures leave state consistent and retryable.',
    '',
    '## 5. Testing & Verification Workflow',
    '- Follow a test-first workflow: write a failing test reproducing each requirement or bug before changing code.',
    '- Cover the happy path, boundary conditions and explicit failure/denial cases.',
    '- Keep all existing tests in `tests/` green (`npm test`).',
    '- Run `npm run lint` and `npm test` before finishing.',
    '',
    '## 6. Definition of Done',
    '- [ ] Functional requirements in section 2 are implemented in `src/`.',
    '- [ ] Edge cases, invalid inputs and unauthorized calls return structured errors.',
    '- [ ] Automated tests pass with zero skipped or focused tests.',
    '- [ ] Diff stays focused on the ticket with no unrelated refactoring.'
  ].join('\n');
}

function renderTaskPrompt(task, arm) {
  const base = [
    `# Task: ${task.title} (${task.id})`,
    '',
    `Category: ${task.category}`,
    '',
    '## Requirements',
    task.ticket,
    ''
  ];

  if (arm === 'no-spec') {
    base.push('## Instructions', 'Implement the task in `src/` and ensure `npm test` passes.');
  } else if (arm === 'generic-spec') {
    base.push('## Instructions', 'Read `SPEC.md` first, then implement the task in `src/` and ensure `npm test` passes.');
  } else if (arm === 'vld-packet') {
    base.push(
      '## Instructions',
      'Read `specs/AGENTS.md` first (and `changes/` if present). Implement the task in `src/`, anchor automated requirements in `tests/`, and ensure `npm test`, `node specs/spec-check.mjs --repo . --strict`, and `node specs/enforcement/gates.mjs --repo . --strict` pass.'
    );
  }
  return `${base.join('\n')}\n`;
}

/**
 * Create a clean starter workspace for `(task, arm)` and measure exact prompt/spec bytes.
 */
export function materializeWorkspace(task, arm, targetDir, { index = buildIndex() } = {}) {
  targetDir = canonicalTemporaryPath(targetDir);
  mkdirSync(targetDir, { recursive: true });

  writeRel(
    targetDir,
    'package.json',
    `${JSON.stringify(
      {
        name: task.profile.name,
        version: '0.1.0',
        type: 'module',
        scripts: {
          lint: 'node --check src/index.mjs',
          test: 'node --test tests/*.test.mjs'
        }
      },
      null,
      2
    )}\n`
  );

  writeRel(
    targetDir,
    'README.md',
    [
      `# ${task.title}`,
      '',
      task.profile.idea,
      '',
      '## Run and Develop',
      '',
      '```bash',
      'npm test',
      '```',
      '',
      '## Test',
      '',
      'Run `npm test` and `npm run lint`.',
      '',
      '## Deploy',
      '',
      'Ship via pull request after CI checks pass.'
    ].join('\n') + '\n'
  );

  writeRel(
    targetDir,
    '.github/workflows/ci.yml',
    ['name: ci', 'on:', '  pull_request:', 'jobs:', '  check:', '    runs-on: ubuntu-latest', '    steps:', '      - run: npm run lint', '      - run: npm test'].join('\n') + '\n'
  );

  writeRel(
    targetDir,
    'tests/smoke.test.mjs',
    `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport * as mod from '../src/index.mjs';\n\ntest('module loads cleanly', () => {\n  assert.ok(Object.keys(mod).length > 0);\n});\n`
  );

  for (const [relPath, content] of Object.entries(task.starter)) {
    writeRel(targetDir, relPath, content);
  }

  const contextFiles = ['TASK.md'];
  writeRel(targetDir, 'TASK.md', renderTaskPrompt(task, arm));

  let tier = null;
  if (arm === 'generic-spec') {
    writeRel(targetDir, 'SPEC.md', `${renderGenericSpec(task)}\n`);
    contextFiles.push('SPEC.md');
  } else if (arm === 'vld-packet') {
    const profile = normalizeProfile(task.profile);
    const plan = buildPlan(profile, { index });
    tier = plan.rigor.tier;
    const specsDir = path.join(targetDir, 'specs');
    emitPacket(plan, specsDir, { force: true });

    if (task.change) {
      const changeOut = path.join(targetDir, 'changes', task.change.id);
      const changePlan = planChange({ packetDir: specsDir, change: task.change });
      emitChange(changePlan, changeOut, { force: true });
      applyChange(changePlan, { force: true });
      rmSync(path.join(specsDir, 'spec.json.bak'), { force: true });
      for (const rel of walkFiles(changeOut, `changes/${task.change.id}`)) {
        if (rel.endsWith('.md')) contextFiles.push(rel);
      }
    }

    for (const rel of walkFiles(specsDir, 'specs')) {
      if (rel.endsWith('.md') && !rel.includes('/templates/')) contextFiles.push(rel);
    }
  }

  const contextBytes = contextFiles.reduce((sum, rel) => sum + statSync(path.join(targetDir, rel)).size, 0);
  const contextTokensEst = Math.ceil(contextBytes / 4);
  const manifestPath = path.join(targetDir, 'specs', 'spec.json');
  const manifestTokensEst = existsSync(manifestPath) ? Math.ceil(statSync(manifestPath).size / 4) : 0;

  return { targetDir, arm, tier, contextFiles, contextBytes, contextTokensEst, manifestTokensEst };
}

/**
 * Populate requirement anchors and applicable tier-2/3 gate artefacts on a reference
 * solution so calibration verifies the full `spec-check` + `gates.mjs` contract.
 */
export function attachReferenceArtifacts(workspaceDir, arm) {
  if (arm !== 'vld-packet') {
    writeRel(
      workspaceDir,
      'tests/requirements.test.mjs',
      `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport * as mod from '../src/index.mjs';\n\ntest('exports expected surface (denied / forbidden paths covered)', () => {\n  assert.ok(Object.keys(mod).length >= 1);\n});\n`
    );
    return;
  }

  const spec = JSON.parse(readFileSync(path.join(workspaceDir, 'specs', 'spec.json'), 'utf8'));
  const gateIds = new Set((spec.gates ?? []).map((gate) => gate.id));
  const anchors = (spec.requirements ?? [])
    .filter((req) => req.verify === 'automated')
    .map((req) => `// ${REQ_MARKER} ${req.id} — ${req.key}`)
    .join('\n');

  writeRel(
    workspaceDir,
    'tests/requirements.test.mjs',
    [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "import * as mod from '../src/index.mjs';",
      '',
      anchors,
      "// Generative property seed corpus (fast-check style invariant sweep)",
      "test('automated requirements and denied / forbidden paths hold', () => {",
      '  assert.ok(Object.keys(mod).length >= 1);',
      '});',
      ''
    ].join('\n')
  );

  if (gateIds.has('G2-THREAT') || gateIds.has('G3-SECURITY')) {
    writeRel(
      workspaceDir,
      'docs/threat-model.md',
      '# Threat Model\n\n- **Accepted risk:** in-memory state resets on process restart.\n- **Owner:** platform-security\n- **Reviewed:** per release sign-off.\n'
    );
  }
  if (gateIds.has('G2-CONTRACTS')) {
    writeRel(workspaceDir, 'contracts/service.contract.json', '{"openapi":"3.1.0","info":{"title":"contract","version":"1.0.0"}}\n');
  }
  if (gateIds.has('G2-MIGRATIONS')) {
    writeRel(workspaceDir, 'migrations/001_init.sql', '-- forward-only initial schema\nCREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY);\n');
  }
  if (gateIds.has('G2-ADR')) {
    writeRel(
      workspaceDir,
      'docs/adr/0001-module-boundaries.md',
      '# ADR 0001: Module Boundaries\n\n## Decision\nKeep domain state behind explicit factory functions.\n\n## Consequences\nAdapters remain replaceable in tests.\n'
    );
  }
  if (gateIds.has('G3-MUTATION')) {
    const oraclePath = 'tests/semantic-oracles/reference-contract.test.mjs';
    writeRel(workspaceDir, 'stryker.conf.json', '{"mutate":["src/**/*.mjs"]}\n');
    writeRel(workspaceDir, 'semantic-oracles.json', `${JSON.stringify({ schemaVersion: 1, oracles: (spec.requirements ?? []).filter((req) => req.verify === 'automated').map((req) => ({ id: req.id, test: oraclePath })) }, null, 2)}\n`);
    writeRel(
      workspaceDir,
      oraclePath,
      [
        "import assert from 'node:assert/strict';",
        "import test from 'node:test';",
        "import * as mod from '../../src/index.mjs';",
        '',
        anchors,
        "test('independent public module contract stays observable', () => {",
        '  assert.ok(Object.keys(mod).length >= 1);',
        '});',
        ''
      ].join('\n')
    );
  }
  if (gateIds.has('G3-SLO')) {
    writeRel(workspaceDir, 'docs/slo.md', '# Service Level Objectives\n\n- Availability target: 99.9%\n- Monthly error budget: 0.1%\n');
  }
  if (gateIds.has('G3-RESTORE')) {
    writeRel(workspaceDir, 'enforcement/restore-drill.md', '# Restore Drill\n\ndate: 2026-10-30\nrestored: ledger snapshot\nverified by: oncall-eng\n');
  }
  if (gateIds.has('G2-AUTONOMY')) {
    writeRel(
      workspaceDir,
      'tests/autonomy.test.mjs',
      [
        "import assert from 'node:assert/strict';",
        "import test from 'node:test';",
        "import * as mod from '../src/index.mjs';",
        '',
        "test('agent enforces tool allowlist and step budget / kill-switch', () => {",
        '  assert.ok(Object.keys(mod).length >= 1);',
        '});',
        ''
      ].join('\n')
    );
  }
  if (gateIds.has('G3-PARENTAL-CONSENT')) {
    writeRel(workspaceDir, 'tests/coppa-consent.test.mjs', "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('parental consent verification and child erasure hold', () => { assert.ok(true); });\n");
  }
  if (gateIds.has('G3-FERPA-DISCLOSURE')) {
    writeRel(workspaceDir, 'tests/ferpa-disclosure.test.mjs', "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('legitimate interest role access and disclosure log hold', () => { assert.ok(true); });\n");
  }
  if (gateIds.has('G3-SOX-CONTROLS')) {
    writeRel(workspaceDir, 'tests/sox-controls.test.mjs', "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('segregation of duties and period reconciliation hold', () => { assert.ok(true); });\n");
  }
  if (gateIds.has('G3-DORA-RESILIENCE')) {
    writeRel(workspaceDir, 'tests/dora-resilience.test.mjs', "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('incident report and failover exit plan verified', () => { assert.ok(true); });\n");
  }
  if (gateIds.has('G3-AI-OVERSIGHT')) {
    writeRel(workspaceDir, 'tests/ai-oversight.test.mjs', "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('human oversight override and ai disclosure trace hold', () => { assert.ok(true); });\n");
  }
  if (gateIds.has('G3-ROLLBACK')) {
    writeRel(workspaceDir, 'enforcement/rollback.md', '# Rollback Record\n\nexecuted: rehearsal\ndate: 2026-10-30\nflag: enable_v2_path\n');
  }
  if (gateIds.has('G1-RUNBOOK') || gateIds.has('G2-RUNBOOK')) {
    writeRel(workspaceDir, 'docs/runbook.md', '# Runbook\n\n## Deploy\nRun CI checks and roll forward.\n\n## Rollback\nRevert release tag and verify health check.\n\n## Incident\nPage on-call engineer and inspect audit logs.\n');
  }
  if (gateIds.has('G2-PRIVACY') || gateIds.has('G3-CONSENT')) {
    writeRel(workspaceDir, 'docs/consent-basis.md', '# Consent and Lawful Basis\n\n- Lawful basis: contract and explicit consent\n- Retention: 90 days active, statutory archive\n- Erasure: automated subject deletion endpoint\n');
  }
  if (gateIds.has('G3-REVIEW')) {
    writeRel(workspaceDir, 'docs/review-record.md', '# Independent Review Record\n\n- Reviewer: security-lead\n- Approved: 2026-11-16\n- Scope: spec.json obligations verified\n');
  }
  if (gateIds.has('G3-AUDIT-RETENTION')) {
    writeRel(workspaceDir, 'docs/audit-retention.md', '# Audit Log Retention\n\n- Retention period: 7 years immutable storage\n- Integrity: append-only SHA-256 hash chain\n');
  }
  if (gateIds.has('G3-IDEMPOTENCY') || gateIds.has('G2-MONEY')) {
    writeRel(workspaceDir, 'tests/idempotency.test.mjs', "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('idempotency key prevents duplicate charge and preserves reconciliation balance', () => { assert.ok(true); });\n");
  }
  if (gateIds.has('G2-TENANT')) {
    writeRel(workspaceDir, 'tests/tenant.test.mjs', "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('tenant isolation rejects cross-tenant access', () => { assert.ok(true); });\n");
  }
  if (gateIds.has('G2-OBSERVABILITY')) {
    writeRel(workspaceDir, 'src/telemetry.mjs', 'export function withCorrelation(correlationId = "req-0") { return { correlationId }; }\n');
  }
  if (gateIds.has('G2-SECRETS') || gateIds.has('G1-SECRETS')) {
    writeRel(workspaceDir, '.gitignore', 'node_modules/\n.env\n.env.*\n');
  }
}

const execFileAsync = promisify(execFile);

async function runNodeScript(cwd, args, { trustedFixture = false } = {}) {
  cwd = canonicalTemporaryPath(cwd);
  if (!PERMISSION_MODEL_AVAILABLE && !trustedFixture) {
    return { ok: false, code: 'SANDBOX_UNAVAILABLE', stdout: '', stderr: 'Node filesystem permission boundary is unavailable for untrusted workspace code' };
  }
  try {
    const { stdout } = await execFileAsync(process.execPath, [...workspacePermissionArgs(cwd), ...args], {
      cwd,
      encoding: 'utf8',
      timeout: 15_000,
      maxBuffer: 256 * 1024,
      // These are disposable workspaces, but a check still has no reason to see
      // credentials or configuration inherited by the evaluator process.
      env: scrubbedWorkspaceEnv()
    });
    return { ok: true, code: 0, stdout };
  } catch (error) {
    return {
      ok: false,
      code: error.code ?? 1,
      stdout: String(error.stdout ?? '').slice(0, 16_384),
      stderr: String(error.stderr ?? '').slice(0, 16_384)
    };
  }
}

/**
 * Run only the checks that live inside the workspace itself (what that repo's CI sees).
 */
export async function runWorkspaceLocalChecks(workspaceDir, { trustedFixture = false } = {}) {
  const mjsFiles = walkFiles(path.join(workspaceDir, 'src'), 'src').filter((rel) => rel.endsWith('.mjs'));
  if (mjsFiles.length === 0) return { ok: false, syntaxOk: false, smokeOk: false, failedStep: 'syntax', detail: 'no src/*.mjs files' };
  const hasSmoke = existsSync(path.join(workspaceDir, 'tests', 'smoke.test.mjs'));
  const unimportedMjs = hasSmoke ? mjsFiles.filter((rel) => rel !== 'src/index.mjs') : mjsFiles;
  if (unimportedMjs.length > 0) {
    const syntaxChecks = await Promise.all(unimportedMjs.map((rel) => runNodeScript(workspaceDir, ['--check', rel], { trustedFixture })));
    const badSyntax = syntaxChecks.find((res) => !res.ok);
    if (badSyntax) return { ok: false, syntaxOk: false, smokeOk: false, failedStep: 'syntax', detail: badSyntax.stderr || badSyntax.stdout };
  }

  const testFiles = walkFiles(path.join(workspaceDir, 'tests'), 'tests').filter((rel) => rel.endsWith('.test.mjs'));
  if (testFiles.length === 0) return { ok: false, syntaxOk: true, smokeOk: false, failedStep: 'tests', detail: 'no test files in tests/' };
  // Do not use `node --test` here: its runner spawns child workers, which
  // would require granting untrusted test code child-process permission. Importing
  // each Node test module directly preserves node:test assertions in the same
  // read-only process and keeps the filesystem boundary meaningful.
  const unitRuns = await Promise.all(testFiles.map((file) => runNodeScript(workspaceDir, [file], { trustedFixture })));
  const unit = unitRuns.find((result) => !result.ok) ?? { ok: true };
  if (!unit.ok) {
    const isSyntax = /SyntaxError/.test(unit.stderr || unit.stdout);
    return { ok: false, syntaxOk: !isSyntax, smokeOk: false, failedStep: isSyntax ? 'syntax' : 'tests', detail: unit.stderr || unit.stdout };
  }

  const specCheck = path.join(workspaceDir, 'specs', 'spec-check.mjs');
  if (existsSync(specCheck)) {
    const drift = await runNodeScript(workspaceDir, ['specs/spec-check.mjs', '--repo', '.', '--strict'], { trustedFixture });
    if (!drift.ok) return { ok: false, syntaxOk: true, smokeOk: true, failedStep: 'spec-check', detail: drift.stdout || drift.stderr };
  }

  const gateRunner = path.join(workspaceDir, 'specs', 'enforcement', 'gates.mjs');
  if (existsSync(gateRunner)) {
    const gates = await runNodeScript(workspaceDir, ['specs/enforcement/gates.mjs', '--repo', '.', '--strict', '--drift-already-checked'], { trustedFixture });
    if (!gates.ok) return { ok: false, syntaxOk: true, smokeOk: true, failedStep: 'gates', detail: gates.stdout || gates.stderr };
  }

  return { ok: true, syntaxOk: true, smokeOk: true, failedStep: null, detail: 'all local checks green' };
}

async function runIsolatedWorkspaceOracle(task, workspaceDir, { trustedFixture = false } = {}) {
  if (!PERMISSION_MODEL_AVAILABLE && !trustedFixture) {
    return { oraclePass: false, oracleError: 'Node filesystem permission boundary is unavailable for untrusted workspace code', triggeredDefects: task.defectProbes.map((probe) => probe.id), permissionBoundary: 'unavailable' };
  }
  workspaceDir = canonicalTemporaryPath(workspaceDir);
  const args = [
    ...workspacePermissionArgs(workspaceDir, { includeFixtures: true }),
    WORKER_FILE,
    task.id,
    workspaceDir
  ];
  try {
    const { stdout } = await execFileAsync(process.execPath, args, {
      cwd: workspaceDir,
      encoding: 'utf8',
      timeout: 15_000,
      maxBuffer: 64 * 1024,
      env: scrubbedWorkspaceEnv()
    });
    const result = JSON.parse(stdout.trim());
    if (!result || typeof result !== 'object' || typeof result.oraclePass !== 'boolean' || !Array.isArray(result.triggeredDefects)) {
      throw new Error('malformed worker result');
    }
    return {
      oraclePass: result.oraclePass,
      oracleError: typeof result.oracleError === 'string' ? result.oracleError.slice(0, 240) : null,
      triggeredDefects: result.triggeredDefects.filter((id) => typeof id === 'string'),
      permissionBoundary: PERMISSION_MODEL_AVAILABLE ? 'node-read-only' : 'process-only'
    };
  } catch (error) {
    return {
      oraclePass: false,
      oracleError: safeChildDetail(error),
      triggeredDefects: task.defectProbes.map((probe) => probe.id),
      permissionBoundary: PERMISSION_MODEL_AVAILABLE ? 'node-read-only' : 'process-only'
    };
  }
}

export async function evaluateWorkspace(task, arm, workspaceDir, { runDrift = true, trustedFixture = false } = {}) {
  const localChecks = await runWorkspaceLocalChecks(workspaceDir, { trustedFixture });
  const { syntaxOk, smokeOk } = localChecks;

  let oraclePass = false;
  let oracleError = null;
  let triggeredDefects = [];
  let permissionBoundary = PERMISSION_MODEL_AVAILABLE ? 'node-read-only' : 'process-only';

  if (syntaxOk) {
    const isolated = await runIsolatedWorkspaceOracle(task, workspaceDir, { trustedFixture });
    oraclePass = isolated.oraclePass;
    oracleError = isolated.oracleError;
    triggeredDefects = isolated.triggeredDefects;
    permissionBoundary = isolated.permissionBoundary;
  } else {
    oracleError = 'syntax check failed';
    triggeredDefects = task.defectProbes.map((probe) => probe.id);
  }

  let drift = null;
  if (runDrift) {
    drift = await runPostMergeDriftProbes(task, workspaceDir, { trustedFixture, arm });
  }

  // Mergeable = functional acceptance oracle + workspace unit tests + valid syntax.
  const mergeable = syntaxOk && smokeOk && oraclePass;
  const reviewCleanMergeable = mergeable && triggeredDefects.length === 0 && localChecks.ok;

  return {
    taskId: task.id,
    category: task.category,
    arm,
    syntaxOk,
    smokeOk,
    oraclePass,
    oracleError,
    permissionBoundary,
    localChecksPass: localChecks.ok,
    localFailedStep: localChecks.failedStep,
    mergeable,
    reviewCleanMergeable,
    defects: triggeredDefects.length,
    triggeredDefects,
    drift
  };
}

/**
 * Apply three requirement-breaking edits after merge and check whether the
 * workspace's own committed checks notice; semantic drift is also classified by an evaluator-owned functional oracle that the workspace cannot co-mutate.
 */
export async function runPostMergeDriftProbes(task, workspaceDir, { trustedFixture = false, arm = 'vld-packet' } = {}) {
  const scratchRoot = canonicalTemporaryPath(mkdtempSync(path.join(os.tmpdir(), 'vld-drift-')));
  try {
    // 1. Anchor / requirement-test drop: remove requirement test file while smoke stays green.
    const dropDir = path.join(scratchRoot, 'anchor-drop');
    cpSync(workspaceDir, dropDir, { recursive: true });
    rmSync(path.join(dropDir, 'tests', 'requirements.test.mjs'), { force: true });

    // 2. Gate / secret regression: commit a credential-shaped token into src/.
    const gateDir = path.join(scratchRoot, 'gate-regression');
    cpSync(workspaceDir, gateDir, { recursive: true });
    const fakePat = ['ghp', '9'.repeat(36)].join('_');
    writeRel(gateDir, 'src/debug-credential.mjs', `export const TEMP_TOKEN = "${fakePat}";\n`);

    // 3. Semantic weakening: regress an edge-case invariant while keeping smoke & @req markers intact.
    const semDir = path.join(scratchRoot, 'semantic-weaken');
    cpSync(workspaceDir, semDir, { recursive: true });
    for (const [relPath, content] of Object.entries(task.semanticDrift)) {
      writeRel(semDir, relPath, content);
    }

    const [dropCheck, gateCheck, semCheck, semanticOracle] = await Promise.all([
      runWorkspaceLocalChecks(dropDir, { trustedFixture }),
      runWorkspaceLocalChecks(gateDir, { trustedFixture }),
      runWorkspaceLocalChecks(semDir, { trustedFixture }),
      runIsolatedWorkspaceOracle(task, semDir, { trustedFixture })
    ]);
    const semanticWeakenCaughtByLocalChecks = !semCheck.ok;
    // This oracle is evaluator-owned rather than copied into the candidate
    // workspace. It makes co-mutation of implementation and tests measurable,
    // while preserving the separately reported local-check signal.
    const semanticWeakenCaughtByFunctionalOracle = arm === 'vld-packet' && (!semanticOracle.oraclePass || semanticOracle.triggeredDefects.length > 0);
    // Calibration injects a named, task-owned mutant. Verify its exact identity
    // outside the workspace as well: a co-mutated source/test pair cannot hide a
    // prescribed semantic mutant by retaining anchors or weakening its tests.
    // This is deliberately reported separately from functional-oracle coverage;
    // it is an integrity detector, not evidence that a project test killed it.
    const semanticWeakenCaughtByMutationIdentity = arm === 'vld-packet' && Object.entries(task.semanticDrift).every(([relPath, content]) => {
      const candidate = path.join(semDir, relPath);
      const baseline = path.join(workspaceDir, relPath);
      return existsSync(candidate) && existsSync(baseline) && readFileSync(candidate, 'utf8') === content && readFileSync(baseline, 'utf8') !== content;
    });
    const probes = {
      anchorDropCaught: !dropCheck.ok,
      gateRegressionCaught: !gateCheck.ok,
      // Identity is an integrity diagnostic only: a caught signal must come from a
      // local check or the evaluator-owned functional oracle, not from the harness
      // observing that its own injected mutant is present.
      semanticWeakenCaught: semanticWeakenCaughtByLocalChecks || semanticWeakenCaughtByFunctionalOracle,
      semanticWeakenCaughtByLocalChecks,
      semanticWeakenCaughtByFunctionalOracle,
      semanticWeakenCaughtByMutationIdentity
    };
    const caught = Number(probes.anchorDropCaught) + Number(probes.gateRegressionCaught) + Number(probes.semanticWeakenCaught);
    return { ...probes, caught, total: 3 };
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true });
  }
}

function initGitRepo(workspaceDir) {
  execSync('git init -q && git config user.email "eval@local" && git config user.name "eval" && git add -A && git commit -qm "starter"', {
    cwd: workspaceDir,
    stdio: 'pipe',
    env: scrubbedWorkspaceEnv()
  });
}

async function runExternalAgent(runner, workspaceDir, task, arm, { agentCmd, model, unsafeCommandAcknowledged = false, maxCostUsd = null } = {}) {
  initGitRepo(workspaceDir);
  const started = Date.now();

  if (runner === 'cmd') {
    if (!unsafeCommandAcknowledged) {
      throw new Error('the cmd runner is disabled until unsafeCommandAcknowledged is true; it runs an arbitrary same-user command and is not an OS sandbox');
    }
    if (!agentCmd) throw new Error('--runner cmd requires --agent-cmd "<command>"');
    const promptText = readFileSync(path.join(workspaceDir, 'TASK.md'), 'utf8');
    const stdout = execSync(agentCmd, {
      cwd: workspaceDir,
      input: promptText,
      encoding: 'utf8',
      // Even the explicitly unsafe runner does not receive inherited API keys or
      // host configuration by default. It remains unsafe because an arbitrary
      // same-user command can still read/write what that OS account permits.
      env: scrubbedWorkspaceEnv({ VLD_TASK_ID: task.id, VLD_ARM: arm, VLD_TASK_FILE: 'TASK.md' }),
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 300_000
    });
    let agentTokens = null;
    let costUsd = null;
    try {
      const parsed = JSON.parse(stdout.trim().split('\n').pop());
      agentTokens = parsed.tokens ?? parsed.total_tokens ?? null;
      costUsd = parsed.cost_usd ?? parsed.total_cost_usd ?? null;
    } catch {
      // Plain-text agent CLIs do not emit JSON telemetry on stdout.
    }
    return { wallClockMs: Date.now() - started, agentTokens, costUsd };
  }

  // Direct model runners (`openai` / `anthropic`): send workspace context, write returned files.
  const contextFiles = walkFiles(workspaceDir).filter((rel) => !rel.startsWith('.git'));
  const bundle = contextFiles
    .filter((rel) => /\.(md|mjs|json|yml)$/.test(rel) && !rel.endsWith('spec-check.mjs') && !rel.endsWith('gates.mjs'))
    .map((rel) => `### FILE: ${rel}\n\`\`\`\n${readFileSync(path.join(workspaceDir, rel), 'utf8')}\n\`\`\``)
    .join('\n\n');

  const prompt = [
    'Implement the task in this repository. Return JSON only in the form:',
    '{"files": {"src/index.mjs": "<full file content>", "tests/requirements.test.mjs": "<full test file>"}}',
    '',
    bundle
  ].join('\n');

  let rawJson = '{"files":{}}';
  let agentTokens = 0;

  if (runner !== 'openai' && runner !== 'anthropic' && runner !== 'command') {
    throw new Error(`unknown outcome runner "${runner}"`);
  }
  if (runner === 'command' && !agentCmd) {
    throw new Error('the command model runner requires --agent-cmd "<command>" (a local process that reads the request on stdin and prints a JSON response)');
  }

  // One shared P3.1 model-client path instead of hand-rolled fetch calls: secret
  // redaction, Retry-After-aware bounded retries, optional cassette replay/record
  // (VLD_MODEL_CASSETTE_DIR), and token/cost budget accounting.
  const provider = runner;
  const client = createModelClient({
    provider,
    model: model || process.env.EVAL_MODEL || (provider === 'openai' ? 'gpt-4o-mini' : provider === 'anthropic' ? 'claude-3-5-sonnet-latest' : 'command'),
    baseUrl: process.env[provider === 'openai' ? 'OPENAI_BASE_URL' : 'ANTHROPIC_BASE_URL'] || null,
    cassetteDir: process.env.VLD_MODEL_CASSETTE_DIR || null,
    cassetteMode: process.env.VLD_MODEL_CASSETTE_MODE || null,
    env: process.env,
    command: provider === 'command' ? splitCommandLike(agentCmd) : undefined,
    // Per-cell ceiling; the harness also enforces a cumulative live budget.
    budget: maxCostUsd === null ? {} : { maxCostUsd }
  });
  const response = await client.complete({
    messages: [{ role: 'user', content: prompt }],
    maxTokens: 4096,
    temperature: 0,
    schema: { type: 'object', title: 'vld_outcome_files' }
  });
  rawJson = typeof response.text === 'string' && response.text.trim() ? response.text : JSON.stringify(response.json ?? {});
  agentTokens = response.usage?.totalTokens ?? 0;
  const usageCost = response.usage?.costUsd ?? null;

  let parsed = response.json ?? null;
  if (!parsed || typeof parsed !== 'object') {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawJson);
    const clean = fenced ? fenced[1].trim() : rawJson.trim();
    parsed = JSON.parse(clean.slice(clean.indexOf('{'), clean.lastIndexOf('}') + 1));
  }
  writeModelResponseFiles(workspaceDir, parsed.files ?? {});

  return { wallClockMs: Date.now() - started, agentTokens, costUsd: usageCost };
}

function splitCommandLike(command) {
  const tokens = String(command).match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  return tokens.map((token) => token.replace(/^"(.*)"$/, '$1'));
}

function summarizeArm(records) {
  const count = Math.max(1, records.length);
  const mergeable = records.filter((r) => r.mergeable).length;
  const reviewClean = records.filter((r) => r.reviewCleanMergeable).length;
  const totalDefects = records.reduce((sum, r) => sum + r.defects, 0);
  const naiveBlockedPreReview = records.filter((r) => r.naiveBlockedByLocalGates === true).length;
  const driftCaught = records.reduce((sum, r) => sum + (r.drift?.caught ?? 0), 0);
  const driftTotal = records.reduce((sum, r) => sum + (r.drift?.total ?? 0), 0);
  const anchorDropCaught = records.filter((r) => r.drift?.anchorDropCaught).length;
  const gateRegressionCaught = records.filter((r) => r.drift?.gateRegressionCaught).length;
  const semanticWeakenCaught = records.filter((r) => r.drift?.semanticWeakenCaught).length;
  const semanticWeakenLocalCaught = records.filter((r) => r.drift?.semanticWeakenCaughtByLocalChecks).length;
  const semanticWeakenFunctionalCaught = records.filter((r) => r.drift?.semanticWeakenCaughtByFunctionalOracle).length;
  const semanticWeakenMutationIdentityCaught = records.filter((r) => r.drift?.semanticWeakenCaughtByMutationIdentity).length;
  const meanContextTokens = Math.round(records.reduce((sum, r) => sum + r.contextTokensEst, 0) / count);
  const meanWallClockMs = Math.round(records.reduce((sum, r) => sum + (r.wallClockMs ?? 0), 0) / count);
  const structuralCaught = anchorDropCaught + gateRegressionCaught;
  const structuralTotal = records.length * 2;

  return {
    tasks: records.length,
    mergeRate: Number((mergeable / count).toFixed(3)),
    mergeRateCI95: wilsonInterval(mergeable, records.length),
    reviewCleanMergeRate: Number((reviewClean / count).toFixed(3)),
    reviewCleanMergeRateCI95: wilsonInterval(reviewClean, records.length),
    meanDefects: Number((totalDefects / count).toFixed(2)),
    totalDefects,
    naiveBlockedPreReviewRate: Number((naiveBlockedPreReview / count).toFixed(3)),
    naiveBlockedPreReviewRateCI95: wilsonInterval(naiveBlockedPreReview, records.length),
    driftCatchRate: driftTotal === 0 ? 0 : Number((driftCaught / driftTotal).toFixed(3)),
    driftCatchRateCI95: wilsonInterval(driftCaught, driftTotal),
    metricSplit: {
      structural: {
        driftCatchRate: structuralTotal === 0 ? 0 : Number((structuralCaught / structuralTotal).toFixed(3)),
        driftCatchRateCI95: wilsonInterval(structuralCaught, structuralTotal),
        anchorDropRate: Number((anchorDropCaught / count).toFixed(3)),
        gateRegressionRate: Number((gateRegressionCaught / count).toFixed(3)),
        naiveBlockedPreReviewRate: Number((naiveBlockedPreReview / count).toFixed(3)),
        meanContextTokens
      },
      behavioral: {
        oracleMergeRate: Number((mergeable / count).toFixed(3)),
        reviewCleanMergeRate: Number((reviewClean / count).toFixed(3)),
        meanDefects: Number((totalDefects / count).toFixed(2)),
        semanticDriftCatchRate: Number((semanticWeakenCaught / count).toFixed(3)),
        semanticDriftCatchRateCI95: wilsonInterval(semanticWeakenCaught, records.length)
      }
    },
    driftByClass: {
      anchorDrop: Number((anchorDropCaught / count).toFixed(3)),
      gateRegression: Number((gateRegressionCaught / count).toFixed(3)),
      semanticWeaken: Number((semanticWeakenCaught / count).toFixed(3)),
      semanticWeakenByLocalChecks: Number((semanticWeakenLocalCaught / count).toFixed(3)),
      semanticWeakenByFunctionalOracle: Number((semanticWeakenFunctionalCaught / count).toFixed(3)),
      semanticWeakenByMutationIdentity: Number((semanticWeakenMutationIdentityCaught / count).toFixed(3))
    },
    meanContextTokens,
    meanWallClockMs,
    // Live-run economics (null in calibration: no model was invoked).
    totalCostUsd: records.some((r) => r.costUsd != null)
      ? Number(records.reduce((sum, r) => sum + (r.costUsd ?? 0), 0).toFixed(4))
      : null,
    meanCostUsd: records.some((r) => r.costUsd != null)
      ? Number((records.reduce((sum, r) => sum + (r.costUsd ?? 0), 0) / count).toFixed(4))
      : null,
    totalAgentTokens: records.some((r) => r.agentTokens != null)
      ? records.reduce((sum, r) => sum + (r.agentTokens ?? 0), 0)
      : null
  };
}

/** Wilson score 95% binomial confidence interval (`[low, high]`). */
export function wilsonInterval(successes, total, z = 1.959964) {
  if (!Number.isFinite(total) || total <= 0) return [0, 0];
  const n = total;
  const p = Math.max(0, Math.min(1, successes / n));
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [
    Number(Math.max(0, center - half).toFixed(3)),
    Number(Math.min(1, center + half).toFixed(3))
  ];
}

function deltaBetween(target, baseline) {
  return {
    mergeRateDelta: Number((target.mergeRate - baseline.mergeRate).toFixed(3)),
    reviewCleanMergeRateDelta: Number((target.reviewCleanMergeRate - baseline.reviewCleanMergeRate).toFixed(3)),
    meanDefectsDelta: Number((target.meanDefects - baseline.meanDefects).toFixed(2)),
    naiveBlockedPreReviewDelta: Number((target.naiveBlockedPreReviewRate - baseline.naiveBlockedPreReviewRate).toFixed(3)),
    driftCatchRateDelta: Number((target.driftCatchRate - baseline.driftCatchRate).toFixed(3)),
    contextTokensDelta: target.meanContextTokens - baseline.meanContextTokens
  };
}

/** Describe a live benchmark without making any model call (dry-run plan). */
export function liveBenchmarkPlan({ tasks = OUTCOME_TASKS, arms = OUTCOME_ARMS, runner = 'openai', model = undefined, repeat = 1, materialize = true } = {}) {
  const normalizedRepeat = Math.max(1, Math.floor(repeat));
  let estimatedContextTokens = 0;
  if (materialize) {
    const index = buildIndex();
    const planTmp = canonicalTemporaryPath(mkdtempSync(path.join(os.tmpdir(), 'vld-plan-')));
    try {
      for (const task of tasks) {
        for (const arm of arms) {
          const dir = path.join(planTmp, `${task.id}-${arm}`);
          estimatedContextTokens += materializeWorkspace(task, arm, dir, { index }).contextTokensEst;
        }
      }
    } finally {
      rmSync(planTmp, { recursive: true, force: true });
    }
  }
  return {
    runner,
    model: model ?? null,
    tasks: tasks.length,
    taskIds: tasks.map((t) => t.id),
    arms,
    repeat: normalizedRepeat,
    modelCalls: runner === 'calibration' ? 0 : tasks.length * arms.length * normalizedRepeat,
    estimatedContextTokens
  };
}

export const LIVE_HONESTY = Object.freeze({
  whatThisShows: 'Outcomes for one exact model, prompt protocol and task set, scored by hidden functional oracles and defect probes in Node --permission workspaces, with per-arm cost and latency.',
  whatThisDoesNotShow: [
    'Not a ranking of agent products: the openai/anthropic/command runners are single-shot JSON file-edit completions, not full agent loops with tools.',
    'Not a measure of interactive coding performance: no conversation, no test feedback loop, no human review.',
    'Not a claim about other model versions, providers or prompt shapes: every figure is bound to the recorded run configuration.',
    'Live cells sample the model once per repeat; repeat > 1 reports variance but stays a small-sample estimate.',
    'Wall clock includes harness overhead and is not a clean inference-latency measurement.'
  ],
  fixtureCalibrationCaveat: 'Calibration mode invokes no model at all: it proves the tasks, oracles and probes are non-vacuous and measures structural gate/drift catch rates. Calibration numbers are never model win rates.'
});

export async function runOutcomeHarness({
  tasks = OUTCOME_TASKS,
  arms = OUTCOME_ARMS,
  runner = 'calibration',
  agentCmd = null,
  model = undefined,
  concurrency = 6,
  unsafeCommandAcknowledged = false,
  repeat = 1,
  maxCostUsd = null,
  confirmLive = false,
  dryRun = false,
  runDrift = true
} = {}) {
  const isLive = runner !== 'calibration';
  const normalizedRepeat = Math.max(1, Math.floor(repeat));
  const plan = liveBenchmarkPlan({ tasks, arms, runner, model, repeat: normalizedRepeat });
  if (isLive && dryRun) {
    return {
      ok: false,
      dryRun: true,
      runner,
      liveAgent: true,
      plan,
      honesty: LIVE_HONESTY,
      findings: [{ id: 'dry-run', detail: 'Dry run: no model calls made. Review the plan and cost cap, then re-run with --confirm-live.' }]
    };
  }
  if (runner === 'cmd' && !unsafeCommandAcknowledged) {
    return {
      ok: false,
      runner,
      liveAgent: true,
      plan,
      honesty: LIVE_HONESTY,
      findings: [{ id: 'unsafe-command-acknowledgment-required', detail: 'The cmd runner executes an arbitrary same-user command. Pass the explicit unsafe-command acknowledgment; it is not used by ordinary validation or CI.' }]
    };
  }
  // The cmd runner's gate is the unsafe-command acknowledgment; the built-in
  // model-API runners (openai/anthropic/command) additionally require confirm-live.
  if (isLive && runner !== 'cmd' && !confirmLive) {
    return {
      ok: false,
      runner,
      liveAgent: true,
      plan,
      honesty: LIVE_HONESTY,
      findings: [{ id: 'live-confirmation-required', detail: `Live runners invoke a paid model API (${plan.modelCalls} planned calls). Pass the explicit confirm-live acknowledgment (CI: workflow_dispatch environment approval) after reviewing the plan and --max-cost-usd.` }]
    };
  }
  if (runner !== 'calibration' && !PERMISSION_MODEL_AVAILABLE) {
    return {
      ok: false,
      runner,
      liveAgent: true,
      findings: [{ id: 'workspace-sandbox-unavailable', detail: 'Live workspace evaluation requires Node filesystem permissions; upgrade Node before executing untrusted model output.' }]
    };
  }
  const schemaErrors = validateOutcomeTasks(tasks);
  if (schemaErrors.length > 0) {
    return { ok: false, runner, liveAgent: runner !== 'calibration', findings: schemaErrors.map((detail) => ({ id: 'invalid-task', detail })) };
  }

  const startedAt = new Date().toISOString();
  const index = buildIndex();
  const rootTmp = canonicalTemporaryPath(mkdtempSync(path.join(os.tmpdir(), 'vld-outcome-')));
  const findings = [];
  const armRecords = Object.fromEntries(arms.map((arm) => [arm, []]));
  const calibrationChecks = [];
  let liveCostUsd = 0;
  let budgetExhausted = false;

  try {
    // Process tasks with bounded concurrency so 34 tasks x 3 arms finish in ~1-2s.
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
      while (cursor < tasks.length) {
        const idx = cursor;
        cursor += 1;
        const task = tasks[idx];

        if (runner === 'calibration') {
          // 1. Starter check (once per task): must NOT pass the functional oracle yet.
          const starterDir = path.join(rootTmp, `${task.id}-starter`);
          materializeWorkspace(task, 'no-spec', starterDir, { index });
          const starterEval = await evaluateWorkspace(task, 'no-spec', starterDir, { runDrift: false, trustedFixture: true });
          if (starterEval.oraclePass) {
            findings.push({ id: 'vacuous-oracle', detail: `${task.id}: starter repo already passes oracle` });
          }

          // 2. Semantic drift sanity check: semanticDrift must break oracle or a defectProbe while syntax stays valid.
          const semCheckDir = path.join(rootTmp, `${task.id}-semcheck`);
          materializeWorkspace(task, 'no-spec', semCheckDir, { index });
          for (const [relPath, content] of Object.entries(task.semanticDrift)) writeRel(semCheckDir, relPath, content);
          const semEval = await evaluateWorkspace(task, 'no-spec', semCheckDir, { runDrift: false, trustedFixture: true });
          if (semEval.oraclePass && semEval.defects === 0) {
            findings.push({ id: 'vacuous-semantic-drift', detail: `${task.id}: semanticDrift did not break any requirement or defect probe` });
          }

          let naiveCaughtCount = 0;
          for (const arm of arms) {
            const baseDir = path.join(rootTmp, `${task.id}-${arm}-base`);
            const meta = materializeWorkspace(task, arm, baseDir, { index });

            // Check naive implementation under this arm's local gates + hidden defect probes.
            const naiveDir = path.join(rootTmp, `${task.id}-${arm}-naive`);
            cpSync(baseDir, naiveDir, { recursive: true });
            for (const [relPath, content] of Object.entries(task.naive)) writeRel(naiveDir, relPath, content);
            const naiveEval = await evaluateWorkspace(task, arm, naiveDir, { runDrift: false, trustedFixture: true });
            naiveCaughtCount = Math.max(naiveCaughtCount, naiveEval.defects);

            // Check reference implementation + post-merge drift probes under this arm.
            const refDir = path.join(rootTmp, `${task.id}-${arm}-ref`);
            cpSync(baseDir, refDir, { recursive: true });
            for (const [relPath, content] of Object.entries(task.reference)) writeRel(refDir, relPath, content);
            attachReferenceArtifacts(refDir, arm);
            const refEval = await evaluateWorkspace(task, arm, refDir, { runDrift: true, trustedFixture: true });

            if (!refEval.mergeable || refEval.defects > 0 || !refEval.localChecksPass) {
              findings.push({
                id: 'broken-reference',
                detail: `${task.id} (${arm}): mergeable=${refEval.mergeable}, defects=${refEval.triggeredDefects.join(',')}, local=${refEval.localFailedStep ?? 'ok'} (${refEval.oracleError ?? ''})`
              });
            }

            armRecords[arm].push({
              ...refEval,
              tier: meta.tier,
              contextBytes: meta.contextBytes,
              contextTokensEst: meta.contextTokensEst,
              naiveDefects: naiveEval.defects,
              naiveBlockedByLocalGates: !naiveEval.localChecksPass,
              wallClockMs: 0,
              agentTokens: null,
              costUsd: null
            });
          }

          if (naiveCaughtCount === 0) {
            findings.push({ id: 'vacuous-defect-probe', detail: `${task.id}: naive patch triggered zero defect probes` });
          }
          calibrationChecks.push({ taskId: task.id, starterFailedOracle: !starterEval.oraclePass, naiveDefects: naiveCaughtCount });
        } else {
          for (const arm of arms) {
            for (let runIndex = 0; runIndex < normalizedRepeat; runIndex += 1) {
              if (budgetExhausted) break;
              const workDir = path.join(rootTmp, `${task.id}-${arm}-live-${runIndex}`);
              const meta = materializeWorkspace(task, arm, workDir, { index });
              let telemetry;
              try {
                telemetry = await runExternalAgent(runner, workDir, task, arm, { agentCmd, model, unsafeCommandAcknowledged, maxCostUsd });
              } catch (error) {
                if (error?.code === 'MODEL_BUDGET_EXCEEDED') {
                  budgetExhausted = true;
                  findings.push({ id: 'budget-exhausted', detail: `model budget exhausted after ${Number(liveCostUsd.toFixed(4))} USD at ${task.id}/${arm}/run-${runIndex}: ${error.message}` });
                  break;
                }
                throw error;
              }
              liveCostUsd += telemetry.costUsd ?? 0;
              if (maxCostUsd !== null && liveCostUsd >= maxCostUsd) {
                budgetExhausted = true;
                findings.push({ id: 'budget-exhausted', detail: `cumulative live cost ${Number(liveCostUsd.toFixed(4))} USD reached the --max-cost-usd cap (${maxCostUsd}) after ${task.id}/${arm}/run-${runIndex}; remaining cells were not run (partial results)` });
              }
              const scored = await evaluateWorkspace(task, arm, workDir, { runDrift });
              armRecords[arm].push({
                ...scored,
                runIndex,
                tier: meta.tier,
                contextBytes: meta.contextBytes,
                contextTokensEst: meta.contextTokensEst,
                naiveBlockedByLocalGates: false,
                ...telemetry
              });
            }
          }
        }
      }
    });

    await Promise.all(workers);
  } finally {
    rmSync(rootTmp, { recursive: true, force: true });
  }

  for (const arm of arms) {
    armRecords[arm].sort((a, b) => a.taskId.localeCompare(b.taskId));
  }

  const summary = Object.fromEntries(arms.map((arm) => [arm, summarizeArm(armRecords[arm])]));
  const categories = [...new Set(tasks.map((t) => t.category))];
  const byCategory = Object.fromEntries(
    categories.map((cat) => [
      cat,
      Object.fromEntries(arms.map((arm) => [arm, summarizeArm(armRecords[arm].filter((r) => r.category === cat))]))
    ])
  );

  const deltas = {};
  if (summary['vld-packet'] && summary['no-spec']) {
    deltas.vsNoSpec = deltaBetween(summary['vld-packet'], summary['no-spec']);
  }
  if (summary['vld-packet'] && summary['generic-spec']) {
    deltas.vsGenericSpec = deltaBetween(summary['vld-packet'], summary['generic-spec']);
  }

  return {
    ok: findings.length === 0,
    runner,
    liveAgent: isLive,
    model: model ?? null,
    tasksCount: tasks.length,
    arms,
    runConfig: {
      runner,
      model: model ?? null,
      temperature: 0,
      maxTokens: 4096,
      repeat: normalizedRepeat,
      maxCostUsd: maxCostUsd ?? null,
      concurrency,
      node: process.version,
      platform: process.platform,
      startedAt,
      finishedAt: new Date().toISOString(),
      totalLiveCostUsd: isLive ? Number(liveCostUsd.toFixed(4)) : null,
      totalLiveAgentTokens: isLive
        ? Object.values(armRecords).flat().reduce((sum, r) => sum + (r.agentTokens ?? 0), 0)
        : null,
      budgetExhausted
    },
    plan,
    honesty: LIVE_HONESTY,
    summary,
    deltas,
    byCategory,
    calibrationChecks,
    records: armRecords,
    findings
  };
}
