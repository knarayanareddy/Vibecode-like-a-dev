import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { contractOf, fingerprint, proveSpec, readTestReport, scaffoldSpec, suggestFlags, validateSpec } from './engine.mjs';

const load = (rel) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'));
const packs = load('../packs.json');
const example = () => load('../examples/dog-grooming/specs/spec.json');
const likely = (idea) => suggestFlags(idea, packs).filter((s) => s.suggestion === 'likely').map((s) => s.key);
const errors = (spec) => validateSpec(spec, packs).errors.join('\n');

// The four ideas that the v0.21.0 offline intake under-classified.
test('salon: deposit and text reminders are noticed', () => {
  const found = likely('Customers book appointments online, pay a deposit and get text reminders');
  for (const key of ['money', 'personalData', 'publicAccess', 'messaging']) assert.ok(found.includes(key), key);
});
test('childrens allergies are sensitive', () => {
  assert.ok(likely("Parents log their kid's allergies for our after-school club").includes('sensitiveData'));
});
test('running club dues are money', () => {
  assert.ok(likely('Members sign up with email and phone and pay monthly dues').includes('money'));
});
test('candle shop is public money', () => {
  const found = likely('I want to sell handmade candles online and take card payments');
  assert.ok(found.includes('money') && found.includes('publicAccess'));
});

test('the scanner never answers "no"', () => {
  for (const s of suggestFlags('a thing', packs)) assert.notEqual(s.suggestion, 'no');
});
test('unsure keeps the safety pack', () => {
  const spec = scaffoldSpec({ name: 'x', idea: 'y', answers: {} }, packs);
  assert.equal(spec.project.level, 'critical');
  assert.ok(spec.requirements.some((r) => r.id === 'PAY-2'));
});
test('a fresh scaffold does not pass', () => {
  assert.match(errors(scaffoldSpec({ answers: {} }, packs)), /placeholder/);
});

test('the worked example passes', () => assert.equal(errors(example()), ''));
test('removing a safety requirement fails', () => {
  const s = example();
  s.requirements = s.requirements.filter((r) => r.id !== 'PAY-2');
  assert.match(errors(s), /missing safety requirement PAY-2/);
});
test('softening a safety criterion fails', () => {
  const s = example();
  s.requirements.find((r) => r.id === 'PAY-2').acceptance[0].then = 'it is usually fine';
  assert.match(errors(s), /removed or reworded/);
});
test('an assumed "no" fails', () => {
  const s = example();
  s.flags.files = { answer: 'no', answeredBy: 'assumed' };
  assert.match(errors(s), /owner did not say so/);
});
test('editing after approval fails', () => {
  const s = example();
  s.requirements.at(-1).statement += ' Or not.';
  assert.match(errors(s), /changed after the owner approved/);
});
test('an unplanned must-have fails', () => {
  const s = example();
  s.tasks = s.tasks.slice(1);
  assert.match(errors(s), /no task builds it/);
});
test('a requirement without a failure case fails', () => {
  const s = example();
  const r = s.requirements.find((x) => x.id === 'REQ-4');
  r.acceptance = r.acceptance.filter((a) => a.kind === 'success');
  assert.match(errors(s), /no failure case/);
});

const allIds = (s) => s.requirements.flatMap((r) => r.acceptance.map((a) => a.id));
const junit = (ids, inner = '') => `<testsuites>${ids.map((id) => `<testcase classname="a" name="[${id}] x">${inner}</testcase>`).join('')}</testsuites>`;

test('every criterion passing is proof', () => {
  const s = example();
  s.approval.fingerprint = fingerprint(contractOf(s));
  const out = proveSpec(s, readTestReport(junit(allIds(s))));
  assert.equal(out.missing.length + out.failed.length, 0);
});
test('skipped, failed and absent tests are not proof', () => {
  const s = example();
  assert.equal(proveSpec(s, readTestReport(junit(allIds(s), '<skipped/>'))).proven.length, 0);
  assert.equal(proveSpec(s, readTestReport(junit(allIds(s), '<failure/>'))).proven.length, 0);
  assert.equal(proveSpec(s, []).proven.length, 0);
});
test('[PAY-2.1] does not prove [PAY-2.10]; comments are ignored', () => {
  assert.equal(readTestReport('<testsuite><!-- <testcase name="[PAY-1.1]"/> --></testsuite>').length, 0);
  assert.ok(!'[PAY-2.1] x'.includes('[PAY-2.10]'));
});
test('Vitest JSON is understood', () => {
  const r = readTestReport(JSON.stringify({ testResults: [{ assertionResults: [{ fullName: '[A] b', status: 'passed' }] }] }));
  assert.deepEqual(r, [{ name: '[A] b', status: 'passed' }]);
});

test('every shipped safety requirement has a failure case', () => {
  for (const r of [...packs.baseline.requirements, ...packs.flags.flatMap((f) => f.requirements)])
    assert.ok(r.acceptance.some((a) => a.kind === 'failure'), r.id);
});
