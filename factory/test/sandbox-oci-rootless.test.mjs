import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildSandboxCommand,
  detectSandboxBackends,
  inspectOciEngine,
  ociUserArgs,
  selectSandboxBackend
} from '../lib/sandbox/backends.mjs';

const passingPreflight = () => ({
  passed: 3,
  total: 3,
  score: 1,
  ok: true,
  failedProbes: [],
  probes: ['exec', 'workspace-write', 'network-deny'].map((id) => ({ id, passed: true, status: 'passed', detail: 'ok' })),
  reason: null
});

// Fake engine `info` runners keyed on the --format template.
const runner = (answers) => (_bin, args) => {
  const template = args[args.indexOf('--format') + 1];
  return Object.hasOwn(answers, template) ? answers[template] : null;
};

test('oci: rootless detection for podman and docker via injected info runners', () => {
  const podman = inspectOciEngine('/usr/bin/podman', { run: runner({ '{{.Host.Security.Rootless}}': 'true\n' }) });
  assert.deepEqual([podman.engine, podman.rootless], ['podman', true]);

  const rootfulPodman = inspectOciEngine('/usr/bin/podman', { run: runner({ '{{.Host.Security.Rootless}}': 'false\n' }) });
  assert.equal(rootfulPodman.rootless, false);

  const rootlessDocker = inspectOciEngine('/usr/bin/docker', {
    run: runner({ '{{json .SecurityOptions}}': '["name=seccomp,profile=builtin","name=rootless","name=cgroupns"]\n' })
  });
  assert.deepEqual([rootlessDocker.engine, rootlessDocker.rootless], ['docker', true]);

  const rootfulDocker = inspectOciEngine('/usr/bin/docker', {
    run: runner({ '{{json .SecurityOptions}}': '["name=seccomp,profile=builtin","name=cgroupns"]\n' })
  });
  assert.equal(rootfulDocker.rootless, false);

  const unknown = inspectOciEngine('/usr/bin/docker', { run: () => null });
  assert.equal(unknown.rootless, null);
});

test('oci: a rootful or undetermined engine never runs the container as root', () => {
  assert.deepEqual(ociUserArgs({ id: 'oci', rootless: true }), []);
  for (const rootless of [false, null, undefined]) {
    const args = ociUserArgs({ id: 'oci', rootless });
    assert.equal(args[0], '--user');
    assert.match(args[1], /^\d+:\d+$/);
    assert.notEqual(args[1].split(':')[0], '0', 'container user is never uid 0');
  }
  assert.deepEqual(ociUserArgs({ id: 'oci', rootless: false, containerUser: '1234:5678' }), ['--user', '1234:5678']);
});

test('oci: buildSandboxCommand adds --user only for rootful engines', (t) => {
  const ws = mkdtempSync(path.join(os.tmpdir(), 'vld-oci-'));
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  const build = (backend) => buildSandboxCommand({ backend, executable: process.execPath, args: ['-e', '0'], workspace: ws, mode: 'write-workspace' }).args;

  const rootful = build({ id: 'oci', executable: '/usr/bin/docker', rootless: false, containerUser: '1001:1001' });
  const userIdx = rootful.indexOf('--user');
  assert.ok(userIdx > 0 && rootful[userIdx + 1] === '1001:1001');
  assert.ok(userIdx < rootful.indexOf('node:22-alpine'), '--user precedes the image');
  for (const flag of ['--read-only', '--cap-drop', 'no-new-privileges']) assert.ok(rootful.includes(flag));
  assert.equal(rootful[rootful.indexOf('--network') + 1], 'none');

  const rootless = build({ id: 'oci', executable: '/usr/bin/podman', rootless: true, containerUser: null });
  assert.equal(rootless.includes('--user'), false);
});

test('oci: probe detail and selected backend record rootful vs rootless mode', () => {
  const rootfulProbe = detectSandboxBackends({
    preflightRunner: passingPreflight,
    ociDiscovery: () => ({ executable: '/usr/bin/docker', imageReady: true, info: { engine: 'docker', rootless: false, evidence: 'SecurityOptions=[]' } })
  });
  const rootfulOci = rootfulProbe.backends.find((b) => b.id === 'oci');
  assert.equal(rootfulOci.available, true);
  assert.equal(rootfulOci.rootless, false);
  assert.equal(rootfulOci.daemonMode, 'rootful');
  assert.match(rootfulOci.containerUser, /^\d+:\d+$/);
  assert.match(rootfulOci.detail, /docker rootful daemon; container runs non-root as --user \d+:\d+/);

  const selected = selectSandboxBackend({
    requested: 'oci',
    preflightRunner: passingPreflight,
    ociDiscovery: () => ({ executable: '/usr/bin/podman', imageReady: true, info: { engine: 'podman', rootless: true, evidence: 'Host.Security.Rootless=true' } })
  });
  assert.equal(selected.rootless, true);
  assert.equal(selected.daemonMode, 'rootless');
  assert.equal(selected.containerUser, null);
  assert.match(selected.detail, /^podman rootless; verified/);

  const missingImage = detectSandboxBackends({
    preflightRunner: passingPreflight,
    ociDiscovery: () => ({ executable: '/usr/bin/docker', imageReady: false, info: { engine: 'docker', rootless: false } })
  }).backends.find((b) => b.id === 'oci');
  assert.equal(missingImage.available, false);
  assert.match(missingImage.detail, /rootful daemon; pull node:22-alpine/);
});
