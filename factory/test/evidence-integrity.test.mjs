/** Evidence ledger integrity beyond the hash chain: truncation, deletion, concurrency. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { appendEvidence, verifyEvidenceChain } from '../lib/evidence.mjs';
import { digest } from '../lib/extension-utils.mjs';

const LEDGER = path.join('.vld', 'evidence', 'evidence.jsonl');
const EVIDENCE_MODULE = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'evidence.mjs')).href;

function project(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'vld-evidence-int-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a truncated tail or a deleted ledger no longer verifies', (t) => {
  const dir = project(t);
  for (let i = 0; i < 5; i += 1) appendEvidence({ projectDir: dir, kind: 'verify', payload: { i } });
  assert.equal(verifyEvidenceChain({ projectDir: dir }).ok, true);

  const file = path.join(dir, LEDGER);
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  writeFileSync(file, `${lines.slice(0, 2).join('\n')}\n`);
  const truncated = verifyEvidenceChain({ projectDir: dir });
  assert.equal(truncated.ok, false);
  assert.match(truncated.errors.join('\n'), /truncated/);
  assert.throws(() => appendEvidence({ projectDir: dir, kind: 'verify' }), { code: 'EVIDENCE_CHAIN_BROKEN' });

  rmSync(file);
  const deleted = verifyEvidenceChain({ projectDir: dir });
  assert.equal(deleted.ok, false);
  assert.match(deleted.errors.join('\n'), /missing/);
});

test('a rehashed rewrite of the head entry disagrees with the checkpoint', (t) => {
  const dir = project(t);
  for (let i = 0; i < 3; i += 1) appendEvidence({ projectDir: dir, kind: 'verify', payload: { i } });
  const file = path.join(dir, LEDGER);
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const last = JSON.parse(lines[2]);
  last.payload = { i: 'FORGED' };
  const { hash, ...body } = last;
  // Recompute with the same canonical digest the ledger uses.
  last.hash = digest(body);
  lines[2] = JSON.stringify(last);
  writeFileSync(file, `${lines.join('\n')}\n`);
  const result = verifyEvidenceChain({ projectDir: dir });
  assert.equal(result.ok, false);
});

test('concurrent appenders serialize: no lost entries and the chain stays valid', async (t) => {
  const dir = project(t);
  const script = `import { appendEvidence } from ${JSON.stringify(EVIDENCE_MODULE)};
for (let i = 0; i < 20; i += 1) appendEvidence({ projectDir: ${JSON.stringify(dir)}, kind: 'verify', payload: { w: process.argv[2], i } });`;
  const runs = Array.from({ length: 6 }, (_, w) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, String(w)], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr))));
  }));
  await Promise.all(runs);
  const result = verifyEvidenceChain({ projectDir: dir });
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.equal(result.entries, 120);
});
