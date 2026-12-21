import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runAcpV1Adapter } from '../index.mjs';

const HASH = 'a'.repeat(64);
const PEER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sdk-peer.mjs');

test('ACP v1 contract smoke: real SDK client completes a session with a real SDK agent peer', async (t) => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'vld-acp-sdk-contract-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const events = [];
  const result = await runAcpV1Adapter({
    spec: { id: 'agent-run-sdk-smoke', missionId: 'fixture-mission', packageId: 'fixture-package', packetDigest: HASH, contextDigest: HASH, requirementIds: ['REQ-001'], workspace },
    policy: { environment: {}, limits: { durationMs: 5_000 }, command: { script: null, executable: process.execPath, args: [PEER] }, capabilities: { reconnect: false } },
    onEvent: (event) => events.push(event)
  });
  assert.equal(result.outcome, 'completed');
  assert.equal(result.exitCode, 0);
  assert.ok(result.outputBytes > 0, 'the SDK peer session update must be counted');
  assert.deepEqual(events.map((event) => event.type), ['started', 'progress', 'completed']);
  assert.equal(events[1].message, 'ACP v1 agent message chunk');
  assert.doesNotMatch(result.outputSummary, /sdk-peer-ok/);
});
