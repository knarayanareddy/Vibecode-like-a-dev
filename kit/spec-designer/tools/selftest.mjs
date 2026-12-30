// node --test spec-designer/tools/selftest.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { approve, bundle, changedSinceApproval, commandArgv, fingerprint, PROTOCOL, proveSpec, readTestReport, renderPacket, scaffoldSpec, suggestFlags, tagsIn, validateSpec, windowsCommand } from './engine.mjs';

const home = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(home, p), 'utf8');
const packs = JSON.parse(read('packs.json'));
const example = () => JSON.parse(read('examples/dog-grooming.spec.json'));
const draft = () => ({ ...example(), approval: null });
const errors = (spec) => validateSpec(spec, packs).errors.join('\n');
const change = (fn) => { const s = draft(); fn(s); return errors(s); };
const req = (s, id) => s.requirements.find((r) => r.id === id);
const passing = (ids) => ids.map((id) => ({ name: `[${id}] works`, status: 'passed' }));
const idsOfTask = (s, task) => s.tasks.find((t) => t.id === task).requirements.flatMap((id) => req(s, id).acceptance.filter((a) => a.verify !== 'manual').map((a) => a.id));

test('the worked example is valid and approved', () => assert.equal(errors(example()), ''));

test('a blank scaffold is rejected until it is filled in', () => {
  const s = scaffoldSpec({ surfaces: ['web'] }, packs);
  assert.match(errors(s), /placeholder/);
  assert.equal(s.project.level, 'critical');
});

test('the word "todo" is ordinary product wording', () => {
  assert.doesNotMatch(change((s) => { req(s, 'REQ-1').acceptance[0].when = 'the customer adds a todo item'; }), /REQ-1\.1/);
});

test('postponing every product requirement is rejected', () => {
  assert.match(change((s) => s.requirements.filter((r) => r.source === 'product').forEach((r) => { r.priority = 'later'; })), /no "must" product requirement/);
});

test('one giant task is rejected', () => {
  assert.match(change((s) => { s.tasks = [{ id: 'T1', title: 'all', demo: 'all', status: 'todo', requirements: s.requirements.map((r) => r.id) }]; }), /split it/);
});

test('"no" needs the owner\'s own words', () => {
  assert.match(change((s) => { s.flags.ai.ownerWords = ''; }), /flags\.ai is "no" without/);
  assert.match(change((s) => { s.flags.ai.answeredBy = 'assumed'; }), /flags\.ai is "no" without/);
});

test('stored data that contradicts a "no" is caught', () => {
  assert.match(change((s) => s.data.records[0].fields.push({ name: 'allergy notes', sensitivity: 'sensitive', purpose: 'x', keep: '1 year' })), /sensitive information answer is "no"/);
});

test('a missing or reworded safety requirement is caught', () => {
  assert.match(change((s) => { s.requirements = s.requirements.filter((r) => r.id !== 'PAY-2'); }), /missing safety requirement PAY-2/);
  assert.match(change((s) => { req(s, 'PAY-2').title = 'Record payments loosely'; }), /PAY-2 title was reworded/);
  assert.match(change((s) => { req(s, 'PAY-2').acceptance[0].then = 'it is mostly recorded once'; }), /PAY-2\.1 was removed or reworded/);
  assert.match(change((s) => { req(s, 'BASE-3').acceptance[0].verify = 'test'; }), /BASE-3\.1/);
});

test('a waiver removes a safety requirement only when the owner accepts it', () => {
  const drop = (acceptedBy) => change((s) => {
    s.requirements = s.requirements.filter((r) => r.id !== 'SAFE-1');
    s.tasks.forEach((t) => { t.requirements = t.requirements.filter((id) => id !== 'SAFE-1'); });
    s.waivers = [{ id: 'SAFE-1', reason: 'Bookings are also kept on paper', acceptedBy }];
  });
  assert.equal(drop('owner'), '');
  assert.match(drop('agent'), /waiver SAFE-1/);
});

test('no discipline may be silent or wrongly skipped', () => {
  assert.match(change((s) => { delete s.disciplines.operations; }), /disciplines\.operations/);
  assert.match(change((s) => { s.disciplines.security = { notNeeded: 'small site' }; }), /cannot be marked notNeeded/);
});

test('unreadable colours are rejected', () => {
  assert.match(change((s) => { s.design.colors.text = '#cccccc'; }), /contrast/);
});

test('a screen without its states is rejected', () => {
  assert.match(change((s) => { s.design.screens[0].empty = ''; }), /empty is empty|: empty/);
});

test('a report path cannot point outside the project or at the spec', () => {
  for (const bad of ['../x.xml', '/etc/hosts', 'specs/spec.json']) assert.match(change((s) => { s.commands.report = bad; }), /commands\.report/);
});

test('commands are split into a program and arguments, without shell syntax', () => {
  assert.deepEqual(commandArgv('node --test "a b" \'c d\'').argv, ['node', '--test', 'a b', 'c d']);
  assert.deepEqual(commandArgv('tool "" "a b"c C:\\dir').argv, ['tool', '', 'a bc', 'C:\\dir']);
  assert.deepEqual(commandArgv('   ').argv, []);
  for (const bad of ['npm test; echo bad', 'npm test && echo hi', 'npm test || true', 'npm test | cat', 'npm test > out', 'npm $(whoami)', 'npm `whoami`', 'npm test\nrm x', 'npm test\u2028rm x', 'npm "unclosed', 'FOO=1 npm test', '"" npm test', '"  " npm test']) {
    assert.ok(commandArgv(bad).error, bad);
  }
});

test('Windows npm and npx run through Node, and other scripts are refused', () => {
  const exec = 'C:\\Program Files\\nodejs\\node.exe';
  const cliFor = (name) => `C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\${name}-cli.js`;
  assert.deepEqual(windowsCommand(['npm', 'test'], exec, cliFor), { program: exec, args: [cliFor('npm'), 'test'], error: null });
  assert.deepEqual(windowsCommand(['NPX.CMD', 'vitest', '--run'], exec, cliFor), { program: exec, args: [cliFor('npx'), 'vitest', '--run'], error: null });
  assert.match(windowsCommand(['npm', 'ci'], exec, () => null).error, /cannot find the npm command/);
  assert.match(windowsCommand(['tool.cmd', 'x'], exec, cliFor).error, /needs a shell/);
  assert.match(windowsCommand(['tool.bat'], exec, cliFor).error, /needs a shell/);
  assert.deepEqual(windowsCommand(['node', 'x.js'], exec, cliFor), { program: 'node', args: ['x.js'], error: null });
});

test('shell syntax in install or test commands is rejected', () => {
  for (const bad of ['npm test; touch x', 'npm test && touch x', 'npm test | cat', 'npm test > out', 'npm $(id)', 'npm `id`', 'npm test\n', 'FOO=1 npm test']) {
    assert.match(change((s) => { s.commands.test = bad; }), /commands\.test must be a simple command/);
  }
  assert.match(change((s) => { s.commands.install = 'npm ci && curl example.com' }), /commands\.install must be a simple command/);
});

test('malformed input reports errors instead of crashing', () => {
  for (const bad of [null, 5, {}, { version: 3 }, { version: 3, requirements: 'no', tasks: {} }]) assert.ok(validateSpec(bad, packs).errors.length);
});

test('every kind of edit after approval is detected', () => {
  for (const edit of [
    (s) => { s.project.idea = 'something else'; },
    (s) => { s.design.screens.pop(); },
    (s) => { s.tasks[0].demo = 'trust me'; },
    (s) => { s.commands.test = 'true'; },
    (s) => { req(s, 'REQ-1').acceptance[0].then = 'anything'; },
    (s) => { s.requirements.reverse(); },
    (s) => { s.tasks.reverse(); }
  ]) {
    const s = example();
    edit(s);
    assert.match(errors(s), /changed after the owner approved/);
  }
});

test('progress and manual checks do not need re-approval', () => {
  const s = example();
  s.tasks[0].status = 'done';
  s.manualChecks.push({ id: 'BASE-1.1', by: 'Sam', date: '2026-02-01', result: 'pass' });
  assert.deepEqual(changedSinceApproval(s), []);
  assert.equal(errors(s), '');
});

test('reformatting does not change the approval', () => {
  const s = example();
  s.project = Object.fromEntries(Object.entries(s.project).reverse());
  assert.equal(errors(s), '');
});

test('approval fingerprints are SHA-256, not a 53-bit hash', () => {
  assert.equal(fingerprint('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const text of ['', 'hello', 'é', '{"a":1}']) assert.match(fingerprint(text), /^[0-9a-f]{64}$/);
  assert.notEqual(fingerprint('abc'), fingerprint('abd'));
  // Cross-check the hand-written hash against Node for padding and multi-block inputs.
  for (const text of ['a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), 'a'.repeat(1000), 'é'.repeat(70), 'x'.repeat(119), 'x'.repeat(120)]) {
    assert.equal(fingerprint(text), createHash('sha256').update(text, 'utf8').digest('hex'), `length ${text.length}`);
  }
  assert.equal(errors(example()), '');
  const old = example();
  old.approval.items = Object.fromEntries(Object.entries(old.approval.items).map(([k, v]) => [k, v.slice(0, 14)]));
  assert.match(errors(old), /changed after the owner approved/);
});

test('work cannot start before approval', () => {
  assert.match(change((s) => { s.tasks[0].status = 'building'; }), /started before/);
});

test('one test naming many criteria proves nothing', () => {
  const s = example();
  const all = s.requirements.flatMap((r) => r.acceptance.map((a) => `[${a.id}]`)).join(' ');
  assert.equal(proveSpec(s, [{ name: all, status: 'passed' }], { release: true }).proven.length, 0);
});

test('only finished tasks need proof until release', () => {
  const s = example();
  s.tasks[0].status = 'done';
  s.manualChecks = ['BASE-1.1', 'BASE-3.1'].map((id) => ({ id, by: 'Sam', date: '2026-02-01', result: 'pass' }));
  const done = proveSpec(s, passing(idsOfTask(s, 'T1')));
  assert.deepEqual(done.missing, []);
  assert.ok(done.pending.length > 0);
  assert.ok(proveSpec(s, passing(idsOfTask(s, 'T1')), { release: true }).missing.length > 0);
});

test('failed and skipped tests are not proof', () => {
  const s = example();
  s.tasks[0].status = 'done';
  assert.ok(proveSpec(s, [{ name: '[REQ-1.1]', status: 'failed' }]).failed.includes('REQ-1.1'));
  assert.ok(proveSpec(s, [{ name: '[REQ-1.1]', status: 'skipped' }]).missing.includes('REQ-1.1'));
});

test('tags work in languages that forbid brackets', () => {
  assert.deepEqual(tagsIn('test_ac_PAY_2_1_repeat'), ['PAY-2.1']);
  assert.deepEqual(tagsIn('Test_ac_PAY_2_12'), ['PAY-2.12']);
  assert.deepEqual(tagsIn('mac_OS_1_1 starts'), []);
});

test('JUnit reports are read, including failures and skips', () => {
  const xml = '<testsuites><testcase name="[A-1.1] a" classname="t/x.test.js"/><testcase name="[A-1.2] b &gt; c" classname="x"><failure message="a/b"/></testcase><testcase name="[A-1.3] c"><skipped/></testcase><!-- <testcase name="[A-1.4]"/> --></testsuites>';
  assert.deepEqual(readTestReport(xml).map((r) => r.status), ['passed', 'failed', 'skipped']);
});

test('everyday wording raises the right questions', () => {
  const likely = (idea) => suggestFlags(idea, packs).filter((f) => f.suggestion === 'likely').map((f) => f.key);
  assert.ok(likely("Parents log their kids' allergies").includes('sensitiveData'));
  assert.ok(likely('An app that tracks my insulin doses').includes('harm'));
  assert.ok(likely('A forum where neighbours post and comment').includes('userContent'));
  assert.ok(likely('I make candles and folks can order them').includes('money'));
});

test('rendered documents come from the spec and are complete', () => {
  const files = renderPacket(example(), packs);
  assert.deepEqual(Object.keys(files).sort(), ['AGENTS.md', 'CLAUDE.md', 'specs/OWNER-SUMMARY.md', 'specs/acceptance.md', 'specs/experience.md', 'specs/product.md', 'specs/spec.json', 'specs/technical.md']);
  for (const text of Object.values(files)) assert.doesNotMatch(text, /undefined|\[object Object\]|__FILL__/);
});

test('SPEC-DESIGNER.md exists and matches the protocol files', () => {
  assert.equal(read('SPEC-DESIGNER.md'), bundle(Object.fromEntries(PROTOCOL.map((n) => [n, read(n)])), packs));
});

// ---- End to end: a real project, real test runs, the real command line ----

function project(testBody, edit = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'spec-'));
  cpSync(home, join(dir, 'spec-designer'), { recursive: true });
  mkdirSync(join(dir, 'specs'));
  const s = draft();
  s.commands = { install: '', test: 'node --test --test-reporter=junit --test-reporter-destination=test-results.xml', report: 'test-results.xml' };
  edit(s);
  writeFileSync(join(dir, 'specs/spec.json'), JSON.stringify(s));
  writeFileSync(join(dir, 'app.test.mjs'), testBody);
  return dir;
}
const cli = (dir, ...args) => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['spec-designer/tools/spec.mjs', ...args], { cwd: dir, encoding: 'utf8', env });
  return { code: r.status, out: r.stdout + r.stderr };
};
const setDone = (dir) => {
  const path = join(dir, 'specs/spec.json');
  const s = JSON.parse(readFileSync(path, 'utf8'));
  s.tasks[0].status = 'done';
  s.manualChecks = ['BASE-1.1', 'BASE-3.1'].map((id) => ({ id, by: 'Sam', date: '2026-02-01', result: 'pass' }));
  writeFileSync(path, JSON.stringify(s));
};
const testsFor = (ids) => `import {test} from 'node:test';\n${ids.map((id) => `test('[${id}] behaves', () => {});`).join('\n')}\n`;

test('end to end: approve, render, build the first slice, CI is green, release is not', () => {
  const dir = project(testsFor(idsOfTask(example(), 'T1')));
  try {
    assert.equal(cli(dir, 'check').code, 0);
    assert.notEqual(cli(dir, 'ci').code, 0, 'unapproved specs must not pass CI');
    assert.equal(cli(dir, 'approve', '--by', 'Sam').code, 0);
    assert.equal(cli(dir, 'render').code, 0);
    assert.ok(existsSync(join(dir, 'specs/OWNER-SUMMARY.md')));
    assert.match(cli(dir, 'ci').out, /nothing to test/i);
    setDone(dir);
    const green = cli(dir, 'ci');
    assert.equal(green.code, 0, green.out);
    const release = cli(dir, 'ci', '--release');
    assert.equal(release.code, 1);
    assert.match(release.out, /NO PROOF/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('end to end: a finished task without tests fails, even with a forged report', () => {
  const dir = project("import {test} from 'node:test';\ntest('unrelated', () => {});\n");
  try {
    cli(dir, 'approve', '--by', 'Sam');
    setDone(dir);
    writeFileSync(join(dir, 'test-results.xml'), `<testsuite>${idsOfTask(example(), 'T1').map((id) => `<testcase name="[${id}]"/>`).join('')}</testsuite>`);
    const r = cli(dir, 'ci');
    assert.equal(r.code, 1);
    assert.match(r.out, /NO PROOF REQ-1\.1/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('end to end: render never overwrites instructions you wrote yourself', () => {
  const dir = project('');
  try {
    writeFileSync(join(dir, 'AGENTS.md'), '# my own rules\n');
    cli(dir, 'render');
    assert.equal(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), '# my own rules\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('end to end: a malformed test report fails cleanly', () => {
  const dir = project("import {test} from 'node:test';\ntest('unrelated', () => {});\n");
  try {
    cli(dir, 'approve', '--by', 'Sam');
    setDone(dir);
    writeFileSync(join(dir, 'test-results.xml'), '{bad json');
    const r = cli(dir, 'prove');
    assert.equal(r.code, 1);
    assert.match(r.out, /cannot read test results/i);
    assert.doesNotMatch(r.out, /\n\s+at /);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('end to end: quoted arguments run without a shell', () => {
  const dir = project(testsFor(idsOfTask(example(), 'T1')), (s) => {
    s.commands.install = 'node -e "process.exit(0)"';
  });
  try {
    assert.equal(cli(dir, 'approve', '--by', 'Sam').code, 0);
    setDone(dir);
    const r = cli(dir, 'ci');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /> install: node -e "process\.exit\(0\)"/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('end to end: a blank install line is skipped, not run', () => {
  const dir = project(testsFor(idsOfTask(example(), 'T1')), (s) => {
    s.commands.install = '   ';
  });
  try {
    assert.equal(cli(dir, 'approve', '--by', 'Sam').code, 0);
    setDone(dir);
    const r = cli(dir, 'ci');
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /> install:/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('end to end: shell syntax never runs', () => {
  const marker = 'shell-injection-marker';
  const dir = project(testsFor(idsOfTask(example(), 'T1')), (s) => {
    s.commands.install = `node --version; touch ${marker}`;
  });
  try {
    cli(dir, 'approve', '--by', 'Sam');
    setDone(dir);
    const r = cli(dir, 'ci');
    assert.equal(r.code, 1);
    assert.match(r.out, /commands\.install must be a simple command/);
    assert.ok(!existsSync(join(dir, marker)), 'shell part must not run');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('end to end (Windows): npm and npx run through Node without a shell', { skip: process.platform !== 'win32' }, () => {
  for (const tool of ['npm', 'npx']) {
    const dir = project(testsFor(idsOfTask(example(), 'T1')), (s) => {
      s.commands.install = `${tool} --version`;
    });
    try {
      assert.equal(cli(dir, 'approve', '--by', 'Sam').code, 0);
      setDone(dir);
      const r = cli(dir, 'ci');
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, new RegExp(`> install: ${tool} --version`));
      assert.match(r.out, /\d+\.\d+\.\d+/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('end to end (Windows): a .cmd command is refused before the test command runs', { skip: process.platform !== 'win32' }, () => {
  const dir = project(testsFor(idsOfTask(example(), 'T1')), (s) => {
    s.commands.install = 'tool.cmd';
  });
  try {
    assert.equal(cli(dir, 'approve', '--by', 'Sam').code, 0);
    setDone(dir);
    const r = cli(dir, 'ci');
    assert.equal(r.code, 1);
    assert.match(r.out, /needs a shell/);
    assert.ok(!existsSync(join(dir, 'test-results.xml')), 'the test command must not run');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('approve() is a pure function', () => {
  const s = draft();
  approve(s, 'x', '2026-01-01');
  assert.equal(s.approval, null);
});
