import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { harvestTranscripts } from '../lib/agent-transcript.mjs';

function scratch(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'vld-harvest-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ws = path.join(dir, 'ws');
  const from = path.join(ws, '.vld', 'agent-transcripts');
  const to = path.join(dir, 'project', '.vld', 'agent-transcripts');
  const outside = path.join(dir, 'outside');
  mkdirSync(outside, { recursive: true });
  return { dir, ws, from, to, outside };
}

const symlinkOk = process.platform !== 'win32';

test('harvest: a transcript symlink pointing outside the workspace is never followed or moved', { skip: !symlinkOk }, (t) => {
  const { ws, from, to, outside } = scratch(t);
  mkdirSync(from, { recursive: true });
  const secret = path.join(outside, 'secret.txt');
  writeFileSync(secret, 'host secret\n');
  symlinkSync(secret, path.join(from, 'run-1.jsonl'));
  writeFileSync(path.join(from, 'run-1.summary.json'), '{"ok":true}\n');

  const moved = harvestTranscripts({ root: ws, from, to, runId: 'run-1' });
  assert.deepEqual(moved.map((p) => path.basename(p)), ['run-1.summary.json']);
  assert.equal(existsSync(path.join(to, 'run-1.jsonl')), false, 'symlink not imported into host .vld');
  assert.equal(readFileSync(secret, 'utf8'), 'host secret\n', 'symlink target untouched');
  assert.equal(existsSync(path.join(from, 'run-1.jsonl')), false, 'symlink removed from workspace');
  assert.ok(moved.rejected.some((r) => /symbolic link/.test(r.reason)));
  assert.equal(lstatSync(path.join(to, 'run-1.summary.json')).isSymbolicLink(), false);
});

test('harvest: a symlinked agent-transcripts directory is rejected without touching its target', { skip: !symlinkOk }, (t) => {
  const { ws, from, to, outside } = scratch(t);
  mkdirSync(path.dirname(from), { recursive: true });
  writeFileSync(path.join(outside, 'run-1.jsonl'), 'outside file\n');
  symlinkSync(outside, from, 'dir');

  const moved = harvestTranscripts({ root: ws, from, to, runId: 'run-1' });
  assert.equal(moved.length, 0);
  assert.equal(readFileSync(path.join(outside, 'run-1.jsonl'), 'utf8'), 'outside file\n', 'file behind a symlinked dir is not moved');
  assert.equal(existsSync(path.join(to, 'run-1.jsonl')), false);
  assert.ok(moved.rejected.length > 0);
});

test('harvest: hardlinks, oversized files, and unexpected names are refused', { skip: !symlinkOk }, (t) => {
  const { ws, from, to, outside } = scratch(t);
  mkdirSync(from, { recursive: true });
  const hostFile = path.join(outside, 'host.jsonl');
  writeFileSync(hostFile, 'host data\n');
  linkSync(hostFile, path.join(from, 'run-1.jsonl'));
  writeFileSync(path.join(from, 'run-1.summary.json'), Buffer.alloc(1024 * 1024 + 1, 0x61));
  writeFileSync(path.join(from, 'other.jsonl'), 'unexpected\n');

  const moved = harvestTranscripts({ root: ws, from, to, runId: 'run-1' });
  assert.equal(moved.length, 0);
  assert.equal(readFileSync(hostFile, 'utf8'), 'host data\n');
  assert.equal(existsSync(path.join(to, 'other.jsonl')), false, 'only expected run filenames are harvested');
  assert.equal(existsSync(path.join(from, 'other.jsonl')), true, 'unexpected names are left alone');
  assert.deepEqual(moved.rejected.map((r) => r.reason).sort(), ['hard-linked file', 'larger than 1048576 bytes']);

  assert.throws(() => harvestTranscripts({ root: ws, from, to, runId: '../escape' }), /invalid transcript run id/);
});

test('harvest: regular transcripts are copied into fresh host files and removed from the workspace', (t) => {
  const { ws, from, to } = scratch(t);
  mkdirSync(from, { recursive: true });
  writeFileSync(path.join(from, 'run-1.jsonl'), '{"seq":1}\n');
  const moved = harvestTranscripts({ root: ws, from, to, runId: 'run-1' });
  assert.equal(moved.length, 1);
  assert.equal(moved.rejected.length, 0);
  assert.equal(readFileSync(path.join(to, 'run-1.jsonl'), 'utf8'), '{"seq":1}\n');
  assert.equal(existsSync(path.join(from, 'run-1.jsonl')), false);
});
