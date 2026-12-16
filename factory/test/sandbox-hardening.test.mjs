/**
 * Regressions for sandbox escapes found in the production-readiness review:
 *  - node-permission does not confine children, so it must refuse allowChildProcess;
 *  - the network-deny preload must cover dgram.Socket and dns.Resolver, not only
 *    the createSocket/lookup convenience functions;
 *  - linux-ns must run in its own PID namespace (no host /proc, no host signals).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detectSandboxBackends, selectSandboxBackend } from '../lib/sandbox/backends.mjs';
import { runSandboxed } from '../lib/sandbox/index.mjs';

const probe = detectSandboxBackends({ executable: process.execPath });
const available = (id) => probe.backends.some((b) => b.id === id && b.available);

function workspace(t, files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'vld-sbx-hard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, name), body);
  return dir;
}

test('node-permission refuses runs that may spawn children, and auto-selection skips it', { skip: !available('node-permission') && 'node-permission unavailable' }, async (t) => {
  assert.throws(() => selectSandboxBackend({ requested: 'node-permission', allowChildProcess: true }), { code: 'SANDBOX_UNAVAILABLE' });
  let auto = null;
  try {
    auto = selectSandboxBackend({ requested: 'auto', allowChildProcess: true });
  } catch (error) {
    assert.equal(error.code, 'SANDBOX_UNAVAILABLE');
  }
  if (auto) assert.notEqual(auto.id, 'node-permission');
  const ws = workspace(t, { 'a.mjs': 'console.log("hi")\n' });
  await assert.rejects(
    runSandboxed({ backend: 'node-permission', executable: process.execPath, args: ['a.mjs'], workspace: ws, allowChildProcess: true }),
    { code: 'SANDBOX_UNAVAILABLE' }
  );
});

test('node-permission network guard blocks new dgram.Socket and dns.Resolver exfiltration', { skip: !available('node-permission') && 'node-permission unavailable' }, async (t) => {
  const listener = dgram.createSocket('udp4');
  const received = [];
  listener.on('message', (m) => received.push(m.toString()));
  await new Promise((resolve) => listener.bind(0, '127.0.0.1', resolve));
  t.after(() => listener.close());
  const port = listener.address().port;
  const ws = workspace(t, {
    'exfil.mjs': `import dgram from 'node:dgram'; import dns from 'node:dns';
const out = [];
try { const s = new dgram.Socket({ type: 'udp4', lookup: (h, o, cb) => cb(null, '127.0.0.1', 4) }); s.send(Buffer.from('UDP_SECRET'), ${port}, '127.0.0.1'); out.push('udp-sent'); } catch (e) { out.push('udp-denied'); }
try { const r = new dns.Resolver(); r.setServers(['127.0.0.1:${port}']); r.resolve4('exfil.example', () => {}); out.push('dns-sent'); } catch (e) { out.push('dns-denied'); }
try { await new dns.promises.Resolver().resolve4('exfil.example'); out.push('dnsp-sent'); } catch (e) { out.push(/denied/.test(e.message) ? 'dnsp-denied' : 'dnsp-error'); }
console.log(out.join(','));
`
  });
  const result = await runSandboxed({ backend: 'node-permission', executable: process.execPath, args: ['exfil.mjs'], workspace: ws, mode: 'read-only' });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.match(result.stdout, /udp-denied,dns-denied,dnsp-denied/, result.stderr);
  assert.deepEqual(received, [], 'nothing reached the host listener');
});

test('linux-ns isolates the PID namespace: host processes are invisible and unkillable', { skip: (process.platform !== 'linux' || !available('linux-ns')) && 'linux-ns unavailable' }, async (t) => {
  const marker = `vld-victim-${process.pid}-${Date.now()}`;
  const victim = spawn('sleep', ['30'], { argv0: marker, stdio: 'ignore' });
  t.after(() => victim.kill('SIGKILL'));
  const ws = workspace(t, {
    'ps.sh': `n=0; for p in $(ls /proc | grep -E '^[0-9]+$'); do n=$((n+1)); if tr '\\0' ' ' < /proc/$p/cmdline 2>/dev/null | grep -q '${marker}'; then echo LEAK; kill -9 $p; fi; done; echo "procs=$n"; kill -0 ${victim.pid} 2>/dev/null && echo SIGNALLED || echo isolated\n`
  });
  const result = await runSandboxed({ backend: 'linux-ns', executable: '/bin/sh', args: ['ps.sh'], workspace: ws, mode: 'read-only' });
  assert.doesNotMatch(result.stdout, /LEAK|SIGNALLED/, result.stdout);
  assert.match(result.stdout, /isolated/);
  assert.equal(victim.exitCode, null, 'host process survived');
});

test('workspace tree digest sees nested node_modules/.vld, symlink retargets and a rewritten .git link', async (t) => {
  const { snapshotWorkspace, workspaceTreeDigest } = await import('../lib/sandbox/receipt.mjs');
  const { mkdirSync, symlinkSync, unlinkSync } = await import('node:fs');
  const ws = workspace(t, { 'a.txt': 'a\n', '.git': 'gitdir: /host/.git/worktrees/x\n' });
  mkdirSync(path.join(ws, 'node_modules'));
  writeFileSync(path.join(ws, 'node_modules', 'dep.js'), 'dep\n');
  const base = workspaceTreeDigest(ws);
  writeFileSync(path.join(ws, 'node_modules', 'dep.js'), 'changed dep\n');
  assert.equal(workspaceTreeDigest(ws), base, 'root node_modules stays host-owned and ignored');

  mkdirSync(path.join(ws, 'src', 'node_modules'), { recursive: true });
  writeFileSync(path.join(ws, 'src', 'node_modules', 'evil.js'), 'evil\n');
  mkdirSync(path.join(ws, 'src', '.vld'));
  writeFileSync(path.join(ws, 'src', '.vld', 'x'), 'x\n');
  const snap = snapshotWorkspace(ws);
  assert.ok(snap.has('src/node_modules/evil.js') && snap.has('src/.vld/x'), 'nested host-owned names are not hiding places');

  const withNested = workspaceTreeDigest(ws);
  writeFileSync(path.join(ws, '.git'), 'gitdir: ./node_modules/.e\n');
  assert.notEqual(workspaceTreeDigest(ws), withNested, 'a rewritten worktree .git link changes the digest');

  if (process.platform !== 'win32') {
    symlinkSync('a.txt', path.join(ws, 'link'));
    const one = workspaceTreeDigest(ws);
    unlinkSync(path.join(ws, 'link'));
    symlinkSync('b.txt', path.join(ws, 'link'));
    assert.notEqual(workspaceTreeDigest(ws), one, 'retargeting a symlink (same length) changes the digest');
  }
});
