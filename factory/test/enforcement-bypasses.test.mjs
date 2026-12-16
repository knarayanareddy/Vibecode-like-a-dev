/**
 * Confirmed enforcement bypasses: each test reproduces a way a coding agent could
 * skip a requirement, weaken a test or drift from the spec while CI stayed green.
 *
 * The shipped checker (spec-check.mjs), `vld verify`, the gate runner, the drift
 * scanner and the review protocol are each exercised directly, because a rule
 * that exists in only one of them is a rule an agent can route around.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { detectSpecDrift } from '../lib/drift.mjs';
import { emitPacket } from '../lib/emit/index.mjs';
import { buildIndex } from '../lib/indexer.mjs';
import { buildPlan } from '../lib/planner.mjs';
import { normalizeProfile } from '../lib/profile.mjs';
import { scanDiffRisks } from '../lib/review.mjs';
import { parseJunitXml, parseTestReport } from '../lib/test-report.mjs';
import { hasAssertionSignal } from '../lib/test-signals.mjs';
import { verifyPacket } from '../lib/verify.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(HERE, '..', 'cli.mjs');
// Built at run time so this file never carries an anchor of its own.
const REQ = ['@', 'req'].join('');

let cachedIndex = null;
const index = () => (cachedIndex ??= buildIndex());

/** A repository with a compiled packet in `specs/`. */
function fixture(t, { git = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vld-bypass-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const packetDir = path.join(root, 'specs');
  const profile = normalizeProfile({
    name: 'bypass-fixture',
    idea: 'A small tool that records and reports a weekly metric for a team.',
    kind: 'web-app',
    stage: 'mvp',
    traits: ['auth', 'persistence'],
    risks: { pii: true }
  });
  emitPacket(buildPlan(profile, { index: index() }), packetDir);
  writeFileSync(path.join(root, 'README.md'), '# App\n\n```bash\nnpm test\n```\n');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, 'tests'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'run.js'), 'export const run = () => 0;\nexport const add = (a, b) => a + b;\n');
  const specPath = path.join(packetDir, 'spec.json');
  const automated = JSON.parse(readFileSync(specPath, 'utf8')).requirements.filter((r) => r.verify === 'automated').map((r) => r.id);
  const sh = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  if (git) {
    sh('init', '-q');
    sh('config', 'user.email', 'test@example.invalid');
    sh('config', 'user.name', 'test');
  }
  return {
    root,
    packetDir,
    specPath,
    automated,
    target: automated[0],
    write: (rel, body) => {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), body);
    },
    editSpec: (mutate) => {
      const spec = JSON.parse(readFileSync(specPath, 'utf8'));
      mutate(spec);
      writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`);
    },
    commit: (msg) => {
      sh('add', '-A');
      sh('commit', '-q', '-m', msg);
      return sh('rev-parse', 'HEAD');
    },
    git: sh,
    check: (...args) => {
      const run = spawnSync(process.execPath, [path.join(packetDir, 'spec-check.mjs'), '--repo', root, ...args], { encoding: 'utf8', cwd: root });
      return { code: run.status, out: `${run.stdout}${run.stderr}`, stdout: run.stdout };
    },
    gates: (...args) => {
      const run = spawnSync(process.execPath, [path.join(packetDir, 'enforcement', 'gates.mjs'), '--repo', root, '--static-only', ...args], { encoding: 'utf8', cwd: root });
      return { code: run.status, out: `${run.stdout}${run.stderr}` };
    }
  };
}

const markDone = (f, ids) => f.editSpec((spec) => {
  for (const r of spec.requirements) r.status = ids.includes(r.id) ? 'done' : 'todo';
});

const strongTest = (ids) =>
  `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { add } from '../src/run.js';\n` +
  ids.map((id, i) => `// ${REQ} ${id}\ntest('adds case ${i}', () => {\n  assert.equal(add(${i}, 1), ${i + 1});\n  assert.deepEqual([add(1, 1)], [2]);\n});\n`).join('');
const weakTest = (ids) =>
  `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { add } from '../src/run.js';\n` +
  ids.map((id, i) => `// ${REQ} ${id}\ntest('adds case ${i}', () => {\n  assert.ok(add(${i}, 1));\n});\n`).join('');

// 1. Deleted test files were invisible to the diff scanner.
test('a deleted strong test re-added elsewhere with weaker assertions is flagged by the diff scanner and drift', (t) => {
  const f = fixture(t, { git: true });
  const ids = f.automated.slice(0, 2);
  f.write('tests/app.test.js', strongTest(ids));
  const base = f.commit('strong tests');
  f.git('rm', '-q', 'tests/app.test.js');
  f.write('tests/aa.test.js', weakTest(ids));
  f.write('src/run.js', 'export const run = () => 1;\nexport const add = (a, b) => a - b;\n');
  const head = f.commit('weaker tests');

  const risks = scanDiffRisks(f.git('diff', '-M', `${base}..${head}`));
  // Without rename pairing it is a pure delete plus a new file.
  const unpaired = scanDiffRisks(f.git('diff', '--no-renames', `${base}..${head}`));
  assert.ok(unpaired.deletedFiles.includes('tests/app.test.js'), JSON.stringify(unpaired.changedFiles));
  assert.ok(unpaired.testWeakening.some((w) => w.file.includes('tests/app.test.js')), JSON.stringify(unpaired.testWeakening));
  assert.deepEqual(unpaired.droppedAnchors, [], 'a moved anchor is not a dropped anchor');
  assert.ok(risks.changedFiles.includes('tests/app.test.js'), `deletion is a changed file: ${risks.changedFiles}`);
  // Git may pair the files as a rename; either way the old path is accounted for.
  assert.ok(risks.deletedFiles.includes('tests/app.test.js') || risks.renamedFiles.some((r) => r.from === 'tests/app.test.js'));
  assert.ok(risks.testWeakening.length > 0, JSON.stringify(risks.testWeakening));
  assert.deepEqual(risks.droppedAnchors, [], 'a moved anchor is not a dropped anchor');

  const drift = detectSpecDrift({ projectDir: f.root, packetDir: 'specs', baseRef: base, headRef: head });
  assert.ok(drift.findings.some((x) => x.kind === 'weakened-test' && x.severity === 'high'), JSON.stringify(drift.findings));
  assert.equal(drift.ok, false);
});

test('a +++ /dev/null header is attributed to the deleted file, not the previous one', () => {
  const diff = [
    'diff --git a/src/a.js b/src/a.js',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -1 +1 @@',
    '-export const a = 1;',
    '+export const a = 2;',
    'diff --git a/tests/b.test.js b/tests/b.test.js',
    'deleted file mode 100644',
    '--- a/tests/b.test.js',
    '+++ /dev/null',
    '@@ -1,3 +0,0 @@',
    `-// ${REQ} REQ-002`,
    "-test('b', () => { assert.equal(b(), 1); });",
    '--- a comment line that starts with two dashes'
  ].join('\n');
  const risks = scanDiffRisks(diff);
  assert.deepEqual(risks.changedFiles, ['src/a.js', 'tests/b.test.js']);
  assert.deepEqual(risks.testWeakening.map((w) => w.file), ['tests/b.test.js']);
  assert.deepEqual(risks.droppedAnchors, [{ file: 'tests/b.test.js', requirement: 'REQ-002' }]);
});

test('a requirement whose assertions move to a weaker file is flagged even when each file looks balanced', () => {
  // File a swaps REQ-001's two strict assertions for two strict ones under REQ-007;
  // file b re-anchors REQ-001 on two loose ones. Each file balances on its own.
  const cross = [
    'diff --git a/tests/a.test.js b/tests/a.test.js',
    '--- a/tests/a.test.js',
    '+++ b/tests/a.test.js',
    '@@ -1,4 +1,4 @@',
    `-// ${REQ} REQ-001`,
    `+// ${REQ} REQ-007`,
    " test('t', () => {",
    '-  assert.equal(total(), 3);',
    '-  assert.deepEqual(items(), [1]);',
    '+  assert.equal(other(), 4);',
    '+  assert.deepEqual(more(), [2]);',
    'diff --git a/tests/b.test.js b/tests/b.test.js',
    '--- a/tests/b.test.js',
    '+++ b/tests/b.test.js',
    '@@ -1,0 +1,4 @@',
    `+// ${REQ} REQ-001`,
    "+test('u', () => {",
    '+  assert.ok(total());',
    '+  assert.ok(items());'
  ].join('\n');
  const risks = scanDiffRisks(cross);
  assert.deepEqual(risks.droppedAnchors, []);
  assert.deepEqual(risks.testWeakening.map((w) => w.requirement), ['REQ-001'], JSON.stringify(risks.testWeakening));
});

// 2. An unreadable diff disabled every diff check.
test('drift reports diff-unavailable for an unknown base ref and still reads a diff with a large fixture', (t) => {
  const f = fixture(t, { git: true });
  const ids = f.automated.slice(0, 1);
  f.write('tests/app.test.js', strongTest(ids));
  const base = f.commit('base');
  const missing = detectSpecDrift({ projectDir: f.root, packetDir: 'specs', baseRef: 'no-such-ref', headRef: 'HEAD' });
  const finding = missing.findings.find((x) => x.kind === 'diff-unavailable');
  assert.ok(finding, JSON.stringify(missing.findings));
  assert.equal(finding.severity, 'high');
  assert.equal(missing.ok, false);

  f.write('tests/fixtures/big.txt', `${'x'.repeat(120)}\n`.repeat(6 * 1024 * 1024 / 121));
  f.write('tests/app.test.js', weakTest(ids));
  const head = f.commit('weaken with a large fixture');
  const big = detectSpecDrift({ projectDir: f.root, packetDir: 'specs', baseRef: base, headRef: head });
  assert.ok(!big.findings.some((x) => x.kind === 'diff-unavailable'), JSON.stringify(big.findings.filter((x) => x.kind === 'diff-unavailable')));
  assert.ok(big.findings.some((x) => x.kind === 'weakened-test'), 'diff checks still run');
});

// 3. Bare `should` and comparison operators read as assertions.
test('a test title containing "should" or a for-loop comparison is not an assertion', (t) => {
  const f = fixture(t);
  f.write('tests/journey.test.js', `import test from 'node:test';\nimport { add } from '../src/run.js';\n// ${REQ} ${f.target}\ntest('should add numbers', () => {\n  // should be 3, expect(add) == 3\n  for (let i = 0; i <= 2; i++) add(1, 2);\n});\n`);
  const result = f.check('--require-assertions');
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /no assertion in the anchored test/);
  const verified = verifyPacket(f.packetDir, { repo: f.root, strict: true, requireAssertions: true });
  assert.ok(verified.errors.some((e) => /journey\.test\.js.*no assertion/.test(e)), verified.errors.join('\n'));

  assert.equal(hasAssertionSignal("test('should add', () => { add(1, 2); });", 'a.test.js'), false);
  assert.equal(hasAssertionSignal('for (let i = 0; i <= 3; i++) { add(i); }', 'a.test.js'), false);
  assert.equal(hasAssertionSignal('add(1, 2).should.equal(3);', 'a.test.js'), true);
  assert.equal(hasAssertionSignal('should.equal(add(1, 2), 3);', 'a.test.js'), true);
  assert.equal(hasAssertionSignal('if got := Add(1, 2); got != 3 { t.Fatalf("got %d", got) }', 'add_test.go'), true);
  assert.equal(hasAssertionSignal('assert add(1, 2) == 3', 'test_add.py'), true);
  assert.equal(hasAssertionSignal('# assert add(1, 2) == 3\nadd(1, 2)', 'test_add.py'), false);
});

// 4. Any passing test whose name contained the requirement id proved it.
test('a passing report entry that merely mentions the requirement id does not prove the anchored test', (t) => {
  const f = fixture(t);
  markDone(f, [f.target]);
  f.write('tests/journey.test.js', strongTest([f.target]));
  writeFileSync(path.join(f.root, 'report.tap'), `TAP version 13\nok 1 - ${f.target} unrelated smoke test\n1..1\n`);
  const result = f.check('--report', 'report.tap');
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, new RegExp(`${f.target} is marked done, but no passing test`));
});

// 5 + 11. A same-named test in another file proved a dead anchored test.
test('a location-free report entry cannot prove an anchored test whose name is declared in two files', (t) => {
  const f = fixture(t);
  markDone(f, [f.target]);
  f.write('tests/journey.test.js', strongTest([f.target]));
  f.write('tests/other.test.js', "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { add } from '../src/run.js';\ntest('adds case 0', () => { assert.equal(add(0, 1), 1); });\n");
  writeFileSync(path.join(f.root, 'report.tap'), 'TAP version 13\nok 1 - adds case 0\n1..1\n');
  const ambiguous = f.check('--report', 'report.tap');
  assert.equal(ambiguous.code, 1, ambiguous.out);
  assert.match(ambiguous.out, /more than one test file/);

  // A file-qualified entry still proves it, however the runner spells the path.
  writeFileSync(
    path.join(f.root, 'junit.xml'),
    `<testsuite><testcase name="adds case 0" classname="test" file="file://${f.root.replace(/\\/g, '/')}//tests/journey.test.js" /></testsuite>\n`
  );
  const qualified = f.check('--report', 'junit.xml');
  assert.equal(qualified.code, 0, qualified.out);

  const verified = verifyPacket(f.packetDir, {
    repo: f.root,
    requireReport: true,
    testReport: parseTestReport('TAP version 13\nok 1 - adds case 0\n1..1\n')
  });
  assert.ok(verified.errors.some((e) => e.includes(f.target) && /more than one test file/.test(e)), verified.errors.join('\n'));
});

// 6 + 7. Skip forms the signals missed, and `vld verify` had no skip check at all.
for (const [label, body] of [
  ['options skip', "test('adds', { skip: true }, () => { assert.equal(add(1, 1), 2); });"],
  ['options todo', "test('adds', { todo: 'later' }, () => { assert.equal(add(1, 1), 2); });"],
  ['skipIf', "test.skipIf(true)('adds', () => { assert.equal(add(1, 1), 2); });"],
  ['this.skip', "it('adds', function () { this.skip(); assert.equal(add(1, 1), 2); });"],
  ['test.skip', "test.skip('adds', () => { assert.equal(add(1, 1), 2); });"]
]) {
  test(`an anchored test skipped via ${label} fails spec-check and vld verify alike`, (t) => {
    const f = fixture(t);
    f.write('tests/journey.test.js', `import assert from 'node:assert/strict';\nimport test, { it } from 'node:test';\nimport { add } from '../src/run.js';\n// ${REQ} ${f.target}\n${body}\n`);
    const result = f.check('--strict', '--require-assertions');
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /skipped, todo or disabled/);
    const verified = verifyPacket(f.packetDir, { repo: f.root, strict: true, requireAssertions: true });
    assert.ok(verified.errors.some((e) => /journey\.test\.js.*skipped, todo or disabled/.test(e)), verified.errors.join('\n'));
    const lenient = verifyPacket(f.packetDir, { repo: f.root });
    assert.ok(lenient.errors.some((e) => /skipped, todo or disabled/.test(e)), 'a skipped anchor is an error without flags, as in spec-check');
  });
}

test('python, JUnit and mocha skip forms are recognised by spec-check and the diff scanner', (t) => {
  const forms = [
    ['tests/test_a.py', '@pytest.mark.skipif(True, reason="x")\ndef test_a():\n    assert run() == 0\n'],
    ['tests/test_b.py', '@pytest.mark.xfail\ndef test_b():\n    assert run() == 0\n'],
    ['tests/test_c.py', '@unittest.skipUnless(False, "x")\ndef test_c(self):\n    assert run() == 0\n'],
    ['tests/BillingTest.java', '@Disabled\n@Test\nvoid bills() { assertEquals(1, run()); }\n']
  ];
  for (const [file, body] of forms) {
    const f = fixture(t);
    const imports = file.endsWith('.py') ? 'import pytest\nimport unittest\nfrom src.run import run\n' : 'import com.acme.Run;\n';
    const comment = file.endsWith('.py') ? '#' : '//';
    f.write(file, `${imports}${comment} ${REQ} ${f.target}\n${body}`);
    const result = f.check('--require-assertions');
    assert.match(result.out, /skipped, todo or disabled/, `${file}: ${result.out}`);
    const risks = scanDiffRisks([`+++ b/${file}`, ...body.split('\n').map((l) => `+${l}`)].join('\n'));
    assert.ok(risks.skippedTests.length > 0, `diff scanner misses ${file}`);
  }
  for (const line of ["+test('a', { skip: true }, () => {});", '+  this.skip();', "+test.skipIf(ci)('a', () => {});"]) {
    assert.equal(scanDiffRisks(`+++ b/tests/a.test.js\n${line}`).skippedTests.length, 1, line);
  }
});

// 8. Editing spec.json turned a strict FAIL into a PASS and drift said nothing.
test('drift blocks on a removed requirement, a verify downgrade and anchors.exclude growth', (t) => {
  const f = fixture(t, { git: true });
  const base = f.commit('base');
  const [removed, downgraded] = f.automated;
  f.editSpec((spec) => {
    spec.requirements = spec.requirements.filter((r) => r.id !== removed);
    spec.requirements.find((r) => r.id === downgraded).verify = 'manual';
    spec.anchors = { ...(spec.anchors ?? {}), exclude: [...(spec.anchors?.exclude ?? []), 'tests/**'] };
  });
  const head = f.commit('relax the spec');
  const drift = detectSpecDrift({ projectDir: f.root, packetDir: 'specs', baseRef: base, headRef: head });
  const kinds = drift.findings.filter((x) => x.severity === 'high').map((x) => `${x.kind}:${x.requirement ?? ''}`);
  assert.ok(kinds.includes(`removed-requirement:${removed}`), kinds.join(', '));
  assert.ok(kinds.includes(`verify-downgrade:${downgraded}`), kinds.join(', '));
  assert.ok(kinds.includes('anchor-exclusion-growth:'), kinds.join(', '));
  assert.equal(drift.ok, false);
});

// 9. anchors.exclude skipped anchors without counting them.
test('anchors in anchors.exclude paths are counted as ignored by spec-check, verify and the gate runner', (t) => {
  const f = fixture(t);
  f.editSpec((spec) => {
    spec.anchors = { ...(spec.anchors ?? {}), exclude: ['fixtures/**'] };
  });
  f.write('fixtures/quoted.test.js', `// ${REQ} ${f.target}\n// ${REQ} ${f.target}\n`);
  const result = f.check('--json');
  assert.equal(JSON.parse(result.stdout).stats.suppressed, 2, result.out);
  const verified = verifyPacket(f.packetDir, { repo: f.root });
  assert.equal(verified.stats.suppressed, 2);
  assert.ok(verified.info.some((entry) => /2 anchor\(s\) ignored/.test(entry)));
  assert.match(f.gates().out, /2 anchor\(s\) ignored/);
});

// 10. JUnit classname was turned into a fake `.py` path.
test('JUnit classname becomes a file only when that file exists', (t) => {
  const surefire = parseJunitXml('<testsuite><testcase name="bills" classname="com.acme.BillingTest" /></testsuite>');
  assert.equal(surefire.cases[0].file, null);
  const node = parseJunitXml('<testsuite><testcase name="adds" classname="test" /></testsuite>');
  assert.equal(node.cases[0].file, null);

  const f = fixture(t);
  f.write('tests/test_billing.py', 'def test_bills():\n    assert True\n');
  const pytest = parseJunitXml('<testsuite><testcase name="test_bills" classname="tests.test_billing" /></testsuite>', { repoRoot: f.root });
  assert.equal(pytest.cases[0].file, 'tests/test_billing.py');

  markDone(f, [f.target]);
  f.write('tests/journey.test.js', strongTest([f.target]));
  const report = parseTestReport('<testsuites><testcase name="adds case 0" time="0.001" classname="test"/></testsuites>', { repoRoot: f.root });
  const verified = verifyPacket(f.packetDir, { repo: f.root, testReport: report });
  assert.ok(!verified.warnings.concat(verified.errors).some((e) => e.includes(f.target) && /did not run/.test(e)), verified.warnings.join('\n'));
});

// A. A missing or corrupt spec.json gave the gate runner zero gates and a PASS.
test('the gate runner fails hard without spec.json and when its gate list is trimmed', (t) => {
  const f = fixture(t);
  const original = readFileSync(f.specPath, 'utf8');
  unlinkSync(f.specPath);
  const missing = f.gates('--strict');
  assert.notEqual(missing.code, 0, missing.out);
  assert.doesNotMatch(missing.out, /PASS/);

  writeFileSync(f.specPath, '{ not json');
  assert.notEqual(f.gates().code, 0);

  const spec = JSON.parse(original);
  const dropped = spec.gates.pop().id;
  writeFileSync(f.specPath, JSON.stringify(spec, null, 2));
  const trimmed = f.gates('--json');
  const summary = JSON.parse(trimmed.out.slice(trimmed.out.indexOf('{')));
  const entry = summary.results.find((r) => r.id === dropped);
  assert.ok(entry, `${dropped} is still evaluated`);
  assert.equal(entry.status, 'fail');
  assert.match(entry.detail, /missing from spec\.json/);
});

// B. The gate runner skipped @req-ignore lines without saying so.
test('the gate runner reports how many anchors were ignored', (t) => {
  const f = fixture(t);
  f.write('tests/journey.test.js', `${strongTest([f.target])}// ${REQ} ${f.target} ${REQ}-ignore quoted in a fixture\n`);
  const run = f.gates();
  assert.match(run.out, /1 anchor\(s\) ignored/, run.out);
});

// C. Python assertions that cannot fail.
for (const assertion of ['assert journey(2) == journey(2)', 'assert journey', 'assert (lambda: True)()']) {
  test(`spec-check rejects the vacuous python assertion \`${assertion}\``, (t) => {
    const f = fixture(t);
    f.write('tests/test_journey.py', `from src.journey import journey\n\n# ${REQ} ${f.target}\ndef test_journey():\n    ${assertion}\n`);
    const result = f.check();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /cannot fail/);
  });
}

// D. --json mixed the human header into the JSON, and --help ran the check.
test('spec-check --json prints only JSON and --help prints usage', (t) => {
  const f = fixture(t);
  const json = f.check('--json');
  assert.doesNotThrow(() => JSON.parse(json.stdout), json.stdout.slice(0, 200));
  const help = f.check('--help');
  assert.equal(help.code, 0);
  assert.match(help.out, /--require-assertions/);
  assert.doesNotMatch(help.out, /requirements have statements/);
});

// E. Vacuity comment/string masking, assertFalse(false), and per-test scoping.
test('spec-check and verify ignore comments/strings in vacuity checks and catch assertFalse(false)', (t) => {
  const f = fixture(t);
  f.write(
    'tests/journey.test.js',
    `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { journey } from '../src/journey.mjs';\n\n// ${REQ} ${f.target}\ntest('ignores prose and fixtures', () => {\n  // expect(true).toBe(true)\n  const doc = 'assert.ok(true)';\n  assert.equal(journey(doc), 'expected');\n});\n`
  );
  const clean = f.check();
  assert.equal(clean.code, 0, clean.out);
  const cleanVerify = verifyPacket(f.packetDir, { repo: f.root });
  assert.ok(!cleanVerify.warnings.some((w) => /cannot fail/.test(w)), cleanVerify.warnings.join('\n'));

  f.write(
    'tests/JourneyTest.java',
    `import org.junit.jupiter.api.Test;\nimport com.acme.Journey;\nclass JourneyTest {\n  // ${REQ} ${f.target}\n  @Test void falseCheck() {\n    assertFalse(false);\n  }\n}\n`
  );
  const bad = f.check();
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /assertFalse\(false\).*cannot fail|cannot fail/);
  const badVerify = verifyPacket(f.packetDir, { repo: f.root });
  assert.ok(badVerify.warnings.concat(badVerify.errors).some((w) => /assertFalse\(false\)/.test(w)), JSON.stringify(badVerify.warnings));
});

test('skip, vacuous and empty checks are scoped per anchored test and catch enclosing skipped suites and decorators above @req', (t) => {
  const f = fixture(t);
  f.write(
    'tests/journey.test.js',
    [
      "import { test } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { journey } from '../src/journey.mjs';",
      '',
      "test.skip('unrelated skipped sibling', () => { assert.equal(1, 1); });",
      "test('unrelated empty sibling', () => {});",
      '',
      `// ${REQ} ${f.target}`,
      "test('anchored clean test', () => {",
      '  assert.equal(journey(1), 2);',
      '});',
      ''
    ].join('\n')
  );
  const clean = f.check('--require-assertions');
  assert.equal(clean.code, 0, clean.out);
  const cleanVerify = verifyPacket(f.packetDir, { repo: f.root });
  assert.ok(
    !cleanVerify.warnings.concat(cleanVerify.errors).some((w) => /skipped|cannot fail|empty/i.test(w)),
    JSON.stringify({ warnings: cleanVerify.warnings, errors: cleanVerify.errors })
  );

  f.write(
    'tests/suite.test.js',
    [
      "import { describe, test } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { journey } from '../src/journey.mjs';",
      "describe.skip('paused suite', () => {",
      `  // ${REQ} ${f.target}`,
      "  test('inside skipped suite', () => { assert.equal(journey(1), 2); });",
      '});',
      ''
    ].join('\n')
  );
  const skippedSuite = f.check();
  assert.equal(skippedSuite.code, 1, skippedSuite.out);
  assert.match(skippedSuite.out, /skipped/);
  const skippedSuiteVerify = verifyPacket(f.packetDir, { repo: f.root });
  assert.ok(skippedSuiteVerify.warnings.concat(skippedSuiteVerify.errors).some((w) => /skipped/.test(w)));

  f.write(
    'tests/test_above.py',
    [
      'import pytest',
      'from src.journey import journey',
      '',
      '@pytest.mark.skipif(True, reason="disabled")',
      `# ${REQ} ${f.target}`,
      'def test_above_req():',
      '    assert journey(1) == 2',
      ''
    ].join('\n')
  );
  const pyCheck = f.check();
  assert.equal(pyCheck.code, 1, pyCheck.out);
  assert.match(pyCheck.out, /skipped/);
});


// E + F. Lean packets failed verify/export; a non-packet printed "verdict: undefined".
test('a lean packet verifies and exports, and verify on a file is a clean usage error', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vld-lean-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = {
    name: 'carepath',
    idea: 'A multi-tenant telehealth platform for small clinics. A clinic admin books an appointment for a patient with a clinician.',
    kind: 'web-app',
    stage: 'mvp',
    traits: ['auth', 'admin', 'persistence'],
    regulation: ['hipaa'],
    risks: { pii: true, regulated: true, multiTenant: true, publicFacing: true }
  };
  writeFileSync(path.join(root, 'p.json'), JSON.stringify(profile));
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: root });
  const compiled = cli('compile', 'p.json', '-o', 'lean', '--lean', '--advisory');
  assert.equal(compiled.status, 0, compiled.stderr);
  const spec = JSON.parse(readFileSync(path.join(root, 'lean', 'spec.json'), 'utf8'));
  assert.equal(spec.packetType, 'lean');
  assert.ok(spec.overlays.length > 0 && spec.overlays.every((o) => typeof o === 'string'), 'fixture exercises lean overlay ids');
  const verified = cli('verify', 'lean');
  assert.equal(verified.status, 0, verified.stdout + verified.stderr);
  assert.doesNotMatch(verified.stdout, /no gate has an executable mechanism/);
  const exported = cli('export', 'kiro', 'lean', '-o', 'kiro');
  assert.equal(exported.status, 0, exported.stdout + exported.stderr);

  const onFile = cli('verify', 'p.json');
  assert.equal(onFile.status, 2, onFile.stdout + onFile.stderr);
  assert.doesNotMatch(onFile.stdout + onFile.stderr, /undefined/);
});
