import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanRiskHints } from '../lib/risk-hints.mjs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const flags = (idea) => JSON.stringify(scanRiskHints({ idea, risks: {} }));

test('plain-language ideas are not silently treated as risk-free', () => {
  assert.match(flags('Customers book appointments online and pay a deposit and get text reminders.'), /payments/);
  assert.match(flags('Customers book appointments online and pay a deposit and get text reminders.'), /publicFacing/);
  assert.match(flags("Parents log their kid's allergies for our after-school club."), /regulated/);
  assert.match(flags('Members sign up with their email and pay monthly dues.'), /payments/);
});

test('generated CI installs dependencies and runs the project test runner', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vld-ci-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'specs'));
  writeFileSync(path.join(dir, 'specs', 'spec.json'), '{"requirements":[]}');
  writeFileSync(path.join(dir, 'specs', 'spec-check.mjs'), '');
  execFileSync(process.execPath, [cli, 'ci', 'init', '--project', dir, '--packet', 'specs'], { cwd: dir });
  const yml = readFileSync(path.join(dir, '.github', 'workflows', 'spec.yml'), 'utf8');
  assert.match(yml, /npm ci/);
  assert.match(yml, /vitest run/);
});

test('arithmetic on literals is treated as an assertion that cannot fail', () => {
  const source = readFileSync(new URL('../templates/spec-check.mjs', import.meta.url), 'utf8');
  const literal = new RegExp(/const LITERAL_ONLY = \/(.+)\/;/.exec(source)[1]);
  assert.ok(literal.test('1 + 1'));
  assert.ok(!literal.test('total + 1'));
});

test('a report whose passing tests name their file is not called empty', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vld-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'spec.json'), '{"requirements":[],"documents":[]}');
  writeFileSync(path.join(dir, 'r.json'), JSON.stringify({ testResults: [{ name: '/x/a.test.js', assertionResults: [{ fullName: 'ok', title: 'ok', status: 'passed' }] }] }));
  const checker = path.join(dir, 'spec-check.mjs');
  writeFileSync(checker, readFileSync(new URL('../templates/spec-check.mjs', import.meta.url)));
  let out;
  try {
    out = execFileSync(process.execPath, [checker, '--repo', dir, '--report', path.join(dir, 'r.json')], { encoding: 'utf8' });
  } catch (error) {
    out = `${error.stdout}${error.stderr}`;
  }
  assert.doesNotMatch(out, /contains no passing test/);
  assert.match(out, /requirements/);
});
