#!/usr/bin/env node
// usage:
//   node tools/spec.mjs check   [specs/spec.json]
//   node tools/spec.mjs approve [specs/spec.json] --by "Your Name"
//   node tools/spec.mjs prove   [specs/spec.json] --report test-results.xml
//   node tools/spec.mjs bundle  [SPEC-DESIGNER.md]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bundle, contractOf, fingerprint, proveSpec, readTestReport, validateSpec } from './engine.mjs';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const packs = JSON.parse(read('packs.json'));
const args = process.argv.slice(2);
const command = args.shift();
const option = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args.splice(i, 2)[1] ?? null;
};
const by = option('--by');
const report = option('--report');
const die = (message, code = 2) => { console.error(message); process.exit(code); };

if (command === 'bundle') {
  const names = ['START-HERE.md', 'protocol/1-interview.md', 'protocol/2-design.md', 'protocol/3-write-the-spec.md', 'protocol/4-challenge.md', 'protocol/5-build.md'];
  const out = args[0] ?? 'SPEC-DESIGNER.md';
  writeFileSync(out, bundle(Object.fromEntries(names.map((n) => [n, read(n)])), packs));
  console.log(`wrote ${out}`);
  process.exit(0);
}
if (!['check', 'approve', 'prove'].includes(command)) die('usage: spec.mjs check|approve|prove|bundle (see the top of this file)');

const file = args[0] ?? 'specs/spec.json';
let spec;
try { spec = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { die(`cannot read ${file}: ${e.message}`); }

const { errors, warnings } = validateSpec(command === 'approve' ? { ...spec, approval: null } : spec, packs);
for (const w of warnings) if (!(command === 'approve' && w.startsWith('not yet'))) console.log(`  note   ${w}`);
for (const e of errors) console.log(`  ERROR  ${e}`);
if (errors.length) die(`\nFAIL: ${errors.length} problem(s) in the spec`, 1);

if (command === 'check') console.log('PASS: the spec is complete and consistent. (This checks the plan, not any code.)');

if (command === 'approve') {
  if (!by) die('approve needs --by "Your Name". Only the owner should run this.');
  spec.approval = { by, fingerprint: fingerprint(contractOf(spec)) };
  writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`);
  console.log(`APPROVED by ${by}`);
}

if (command === 'prove') {
  if (!report) die('prove needs --report <vitest/jest JSON or JUnit XML>');
  if (!spec.approval) die('FAIL: the owner has not approved this spec', 1);
  const results = readTestReport(readFileSync(report, 'utf8'));
  if (!results.length) die('FAIL: the report contains no tests', 1);
  const { proven, failed, missing } = proveSpec(spec, results);
  for (const id of failed) console.log(`  FAILED   ${id}`);
  for (const id of missing) console.log(`  NO PROOF ${id}`);
  console.log(`\n${proven.length} proven, ${failed.length} failed, ${missing.length} without proof`);
  if (failed.length || missing.length) process.exit(1);
}
