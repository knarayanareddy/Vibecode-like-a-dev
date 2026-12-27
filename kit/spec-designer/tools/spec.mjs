#!/usr/bin/env node
// Needs Node 18 or newer. No installs. Run from your project folder:
//   node spec-designer/tools/spec.mjs new      [--surfaces web,api]   start an empty spec
//   node spec-designer/tools/spec.mjs check                           is the plan complete and consistent?
//   node spec-designer/tools/spec.mjs approve  --by "Your Name"       owner only
//   node spec-designer/tools/spec.mjs render                          write the readable documents
//   node spec-designer/tools/spec.mjs ci       [--release]            install, test, then prove
//   node spec-designer/tools/spec.mjs prove    [--release] [--report file]
//   node spec-designer/tools/spec.mjs bundle                          rebuild SPEC-DESIGNER.md
// Every command accepts --spec <path> (default specs/spec.json).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approve, bundle, changedSinceApproval, commandArgv, MARKER, PROTOCOL, proveSpec, readTestReport, renderPacket, scaffoldSpec, validateSpec } from './engine.mjs';

const home = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(home, rel), 'utf8');
const packs = JSON.parse(read('packs.json'));
const args = process.argv.slice(2);
const command = args.shift();
const take = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args.splice(i, 2)[1] ?? null;
};
const has = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? false : Boolean(args.splice(i, 1));
};
const die = (message, code = 1) => { console.error(message); process.exit(code); };

const file = resolve(take('--spec') ?? 'specs/spec.json');
const by = take('--by');
const reportOption = take('--report');
const surfaces = take('--surfaces');
const release = has('--release');
if (args.length) die(`unknown argument: ${args.join(' ')}`, 2);
const root = dirname(dirname(file));

const load = () => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { return die(`cannot read ${file}: ${e.message}`, 2); }
};
const save = (spec) => writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`);

function check(spec) {
  const { errors, warnings } = validateSpec(spec, packs);
  for (const w of warnings) console.log(`  note   ${w}`);
  for (const e of errors) console.log(`  ERROR  ${e}`);
  if (errors.length) die(`\nFAIL: ${errors.length} problem(s) in the spec`);
  console.log('PASS: the spec is complete and consistent. (This checks the plan, not the code.)');
}

function prove(spec) {
  if (!spec.approval) die('FAIL: the owner has not approved this spec');
  const report = resolve(root, reportOption ?? spec.commands.report);
  const anyDue = release || spec.tasks.some((t) => t.status === 'done');
  let results = [];
  if (existsSync(report)) {
    try { results = readTestReport(readFileSync(report, 'utf8')); }
    catch (e) { die(`FAIL: cannot read test results in ${report}: ${e.message}`); }
  }
  if (!results.length && anyDue) die(`FAIL: no test results in ${report}`);
  const { proven, failed, missing, pending, shared } = proveSpec(spec, results, { release });
  for (const name of shared) console.log(`  note   ignored as proof (names several criteria): ${name}`);
  for (const id of failed) console.log(`  FAILED   ${id}`);
  for (const id of missing) console.log(`  NO PROOF ${id}`);
  console.log(`\n${proven.length} proven, ${failed.length} failed, ${missing.length} missing, ${pending.length} not due yet`);
  if (release && spec.tasks.some((t) => t.status !== 'done')) die('FAIL: release check, but not every task is done');
  if (failed.length || missing.length) process.exit(1);
  console.log(release ? 'PASS: every "must" criterion has proof.' : 'PASS: finished tasks have proof.');
}

function run(label, line) {
  if (!line) return;
  const parsed = commandArgv(line);
  if (parsed.error) die(`FAIL: ${label} command is not safe to run: ${parsed.error}`);
  let [program, ...rest] = parsed.argv;
  // Windows .cmd shims need a shell. Run npm and npx through Node directly instead.
  if (process.platform === 'win32' && /^(?:npm|npx)(?:\.cmd)?$/i.test(program)) {
    const name = program.replace(/\.cmd$/i, '').toLowerCase();
    const cli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', `${name}-cli.js`);
    if (!existsSync(cli)) die(`FAIL: ${label} command failed: cannot find ${cli}; use a command that starts with node`);
    rest = [cli, ...rest];
    program = process.execPath;
  } else if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(program)) {
    die(`FAIL: ${label} command failed: ${program} is a Windows script that needs a shell; use a .js entry point or npm/npx`);
  }
  console.log(`\n> ${label}: ${line}`);
  const result = spawnSync(program, rest, { cwd: root, shell: false, stdio: 'inherit' });
  if (result.error) die(`FAIL: ${label} command failed: ${result.error.message}`);
  if (result.status !== 0) die(`FAIL: ${label} command failed`);
}

if (command === 'new') {
  if (existsSync(file)) die(`${file} already exists; not overwriting it`);
  mkdirSync(dirname(file), { recursive: true });
  save(scaffoldSpec({ surfaces: surfaces ? surfaces.split(',').map((s) => s.trim()).filter(Boolean) : ['web'] }, packs));
  console.log(`wrote ${file}. Every __FILL__ must be replaced.`);
} else if (command === 'check') {
  check(load());
} else if (command === 'approve') {
  if (!by) die('approve needs --by "Your Name". Only the owner should run this.', 2);
  const spec = load();
  if (spec?.approval) {
    const changed = changedSinceApproval(spec);
    console.log(changed.length ? `Changed since the last approval: ${changed.join(', ')}` : 'Nothing changed since the last approval.');
  }
  check({ ...spec, approval: null, tasks: (Array.isArray(spec?.tasks) ? spec.tasks : []).map((t) => ({ ...t, status: 'todo' })) });
  const approved = approve(spec, by, new Date().toISOString().slice(0, 10));
  save(approved);
  console.log(`APPROVED by ${by}`);
} else if (command === 'render') {
  const spec = load();
  const { errors } = validateSpec(spec, packs);
  if (errors.length) die(`FAIL: fix the spec first (run check). ${errors.length} problem(s).`);
  for (const [path, text] of Object.entries(renderPacket(spec, packs))) {
    if (path === 'specs/spec.json') continue;
    const target = join(root, path);
    // Never overwrite instructions somebody else wrote.
    if ((path === 'AGENTS.md' || path === 'CLAUDE.md') && existsSync(target) && !readFileSync(target, 'utf8').includes(MARKER)) {
      console.log(`  kept   your own ${path}; add a line telling agents to read specs/spec.json`);
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    console.log(`  wrote  ${path}`);
  }
} else if (command === 'prove') {
  const spec = load();
  check(spec);
  prove(spec);
} else if (command === 'ci') {
  if (!existsSync(file) && !existsSync(dirname(file))) {
    console.log('No specs/ folder yet: nothing to check.');
    process.exit(0);
  }
  const spec = load();
  check(spec);
  if (!spec.approval) die('FAIL: the owner has not approved this spec');
  if (release || spec.tasks.some((t) => t.status !== 'todo')) {
    // A stale or committed report must never count as proof.
    rmSync(resolve(root, spec.commands.report), { force: true });
    run('install', spec.commands.install);
    run('test', spec.commands.test);
    prove(spec);
  } else console.log('No task started yet: nothing to test.');
} else if (command === 'bundle') {
  const files = Object.fromEntries(PROTOCOL.map((n) => [n, read(n)]));
  writeFileSync(join(home, 'SPEC-DESIGNER.md'), bundle(files, packs));
  console.log('wrote SPEC-DESIGNER.md');
} else {
  die('usage: spec.mjs new|check|approve|render|prove|ci|bundle (see the top of this file)', 2);
}
