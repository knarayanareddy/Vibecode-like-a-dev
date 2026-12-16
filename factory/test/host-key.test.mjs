/** Host-held HMAC key: forged receipts and rewritten checkpoints fail; key path is safe. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { appendEvidence, verifyEvidenceChain } from '../lib/evidence.mjs';
import { digest } from '../lib/extension-utils.mjs';
import { HOST_KEY_FILE, hostKeyPath, hostStateDir, loadHostKey } from '../lib/host-key.mjs';
import { createSandboxReceipt, verifySandboxReceipt } from '../lib/sandbox/receipt.mjs';

const POSIX = process.platform !== 'win32';
const LEDGER = path.join('.vld', 'evidence', 'evidence.jsonl');
const HEAD = path.join('.vld', 'evidence', 'evidence.head.json');

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Point the host key at a fresh temp state dir for the duration of one test. */
function stateDir(t) {
  const root = tempDir(t, 'vld-state-');
  const dir = path.join(root, 'vld');
  const previous = process.env.VLD_STATE_DIR;
  process.env.VLD_STATE_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.VLD_STATE_DIR;
    else process.env.VLD_STATE_DIR = previous;
  });
  return dir;
}

const receiptInput = () => ({
  id: 'sbx-forge-1',
  backend: 'node-permission',
  mode: 'write-workspace',
  network: true,
  workspaceDigestBefore: digest('before'),
  workspaceDigestAfter: digest('after'),
  changedPaths: ['src/a.js'],
  outcome: 'failed',
  exitCode: 1,
  startedAt: '2026-01-01T00:00:00.000Z',
  finishedAt: '2026-01-01T00:00:01.000Z',
  durationMs: 1000,
  outputDigest: digest('out'),
  outputBytes: 3
});

const rehash = (receipt) => {
  const { receiptDigest: _d, receiptMac: _m, ...body } = receipt;
  return { ...receipt, receiptDigest: digest(body) };
};

test('a forged receipt with a recomputed digest no longer verifies', (t) => {
  stateDir(t);
  const genuine = createSandboxReceipt(receiptInput());
  assert.match(genuine.receiptMac, /^[a-f0-9]{64}$/);
  assert.deepEqual(createSandboxReceipt(receiptInput()), genuine, 'receipt is deterministic for the same content and key');
  assert.equal(verifySandboxReceipt(genuine).ok, true);
  assert.equal(verifySandboxReceipt(genuine, { requireOsConfinement: true, requireNoNetwork: true }).ok, false);

  const forged = rehash({ ...genuine, backend: 'linux-ns', confinementClass: 'os-namespace', network: false, outcome: 'completed', exitCode: 0 });
  const result = verifySandboxReceipt(forged, { requireOsConfinement: true, requireNoNetwork: true });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /MAC mismatch/);

  // Stripping the MAC does not help: schema 2 always needs one, and a downgrade
  // to legacy schema 1 is refused unless the caller explicitly opts out.
  const { receiptMac: _m, ...unmacd } = forged;
  assert.match(verifySandboxReceipt(unmacd).errors.join('\n'), /missing receiptMac/);
  assert.match(verifySandboxReceipt(unmacd, { requireMac: false }).errors.join('\n'), /missing receiptMac/);
  const { macKeyId: _k, ...legacyBody } = unmacd;
  const legacy = rehash({ ...legacyBody, schemaVersion: 1 });
  const strict = verifySandboxReceipt(legacy, { requireOsConfinement: true, requireNoNetwork: true });
  assert.equal(strict.ok, false);
  assert.match(strict.errors.join('\n'), /legacy unkeyed/);
  const lax = verifySandboxReceipt(legacy, { requireMac: false });
  assert.equal(lax.ok, true, lax.errors.join('\n'));
  assert.equal(lax.legacyUnkeyed, true);
});

test('a receipt made under another host key is rejected', (t) => {
  stateDir(t);
  const genuine = createSandboxReceipt(receiptInput());
  stateDir(t);
  const result = verifySandboxReceipt(genuine);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /no host key|different host key/);
});

test('a rewritten checkpoint with recomputed values no longer verifies', (t) => {
  stateDir(t);
  const project = tempDir(t, 'vld-evidence-mac-');
  for (let i = 0; i < 3; i += 1) appendEvidence({ projectDir: project, kind: 'verify', payload: { i } });
  assert.equal(verifyEvidenceChain({ projectDir: project }).ok, true);
  const head = JSON.parse(readFileSync(path.join(project, HEAD), 'utf8'));
  assert.equal(head.schemaVersion, 2);
  assert.match(head.mac, /^[a-f0-9]{64}$/);

  // Rewrite the head entry, rehash it, and rewrite the checkpoint to match.
  const ledger = path.join(project, LEDGER);
  const lines = readFileSync(ledger, 'utf8').split('\n').filter(Boolean);
  const last = JSON.parse(lines[2]);
  last.payload = { i: 'FORGED' };
  const { hash: _h, ...body } = last;
  last.hash = digest(body);
  lines[2] = JSON.stringify(last);
  writeFileSync(ledger, `${lines.join('\n')}\n`);
  writeFileSync(path.join(project, HEAD), `${JSON.stringify({ ...head, headHash: last.hash })}\n`);
  const rewritten = verifyEvidenceChain({ projectDir: project });
  assert.equal(rewritten.ok, false);
  assert.match(rewritten.errors.join('\n'), /MAC mismatch/);
  assert.throws(() => appendEvidence({ projectDir: project, kind: 'verify' }), { code: 'EVIDENCE_CHAIN_BROKEN' });

  // Truncate and write an unkeyed checkpoint for the shorter chain.
  writeFileSync(ledger, `${lines.slice(0, 2).join('\n')}\n`);
  const second = JSON.parse(lines[1]);
  writeFileSync(path.join(project, HEAD), `${JSON.stringify({ schemaVersion: 1, entries: 2, headHash: second.hash })}\n`);
  const truncated = verifyEvidenceChain({ projectDir: project });
  assert.equal(truncated.ok, false);
  assert.match(truncated.errors.join('\n'), /no valid host-key MAC/);
});

test('the key is created 0600 in a 0700 state dir and never leaks into artifacts', { skip: !POSIX && 'POSIX permissions' }, (t) => {
  const dir = stateDir(t);
  assert.equal(hostStateDir(), dir);
  const key = loadHostKey();
  assert.equal(key.length, 32);
  assert.equal(statSync(hostKeyPath()).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(loadHostKey(), key, 'key is stable across loads');

  const project = tempDir(t, 'vld-evidence-leak-');
  appendEvidence({ projectDir: project, kind: 'verify' });
  const artifacts = [
    JSON.stringify(createSandboxReceipt(receiptInput())),
    readFileSync(path.join(project, HEAD), 'utf8'),
    readFileSync(path.join(project, LEDGER), 'utf8')
  ].join('\n');
  assert.equal(artifacts.includes(key.toString('hex')), false);
  assert.equal(artifacts.includes(key.toString('base64')), false);
});

test('a group/other-readable key file is refused', { skip: !POSIX && 'POSIX permissions' }, (t) => {
  const dir = stateDir(t);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(dir, HOST_KEY_FILE), Buffer.alloc(32, 7), { mode: 0o644 });
  assert.throws(() => loadHostKey(), { code: 'HOST_KEY_UNAVAILABLE' });
});

test('a symlinked key path is refused', { skip: !POSIX && 'symlinks need privileges on Windows' }, (t) => {
  const dir = stateDir(t);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const elsewhere = path.join(tempDir(t, 'vld-key-target-'), 'planted');
  writeFileSync(elsewhere, Buffer.alloc(32, 1), { mode: 0o600 });
  symlinkSync(elsewhere, path.join(dir, HOST_KEY_FILE));
  assert.throws(() => loadHostKey(), { code: 'HOST_KEY_UNAVAILABLE', message: /symbolic link/ });
  assert.throws(() => createSandboxReceipt(receiptInput()), { code: 'HOST_KEY_UNAVAILABLE' });

  // A symlinked state directory is refused too.
  const linkedRoot = tempDir(t, 'vld-state-link-');
  const realDir = path.join(linkedRoot, 'real');
  mkdirSync(realDir, { mode: 0o700 });
  const linkedDir = path.join(linkedRoot, 'vld');
  symlinkSync(realDir, linkedDir);
  process.env.VLD_STATE_DIR = linkedDir;
  assert.throws(() => loadHostKey(), { code: 'HOST_KEY_UNAVAILABLE', message: /symbolic link/ });
});
