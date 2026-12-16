import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMission } from '../lib/missions.mjs';
import { initializeRuntime } from '../lib/runtime.mjs';
import { createRuntimeServer, listenRuntimeServer } from '../lib/runtime-server.mjs';
import { createRuntimeClient } from '../lib/runtime-client.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PACKET = path.join(ROOT, 'examples', 'retro-board', 'spec');
const require = (await import('node:module')).createRequire(import.meta.url);
const extension = require('../studio/vscode/extension.cjs');

function git(project, args) {
  return execFileSync('git', ['-C', project, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function runtimeFixture(t) {
  const project = mkdtempSync(path.join(os.tmpdir(), 'vld-runtime-limits-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  cpSync(PACKET, path.join(project, 'specs'), { recursive: true });
  git(project, ['init', '-q']);
  git(project, ['config', 'user.email', 'limits@example.invalid']);
  git(project, ['config', 'user.name', 'Runtime Limits Test']);
  git(project, ['add', 'specs']);
  git(project, ['commit', '-qm', 'packet']);
  const requirements = JSON.parse(readFileSync(path.join(project, 'specs', 'spec.json'), 'utf8')).requirements.map((entry) => entry.id);
  const mission = createMission({
    projectDir: project,
    packetDir: 'specs',
    definition: { schemaVersion: 1, id: 'limits-runtime', title: 'Exercise Runtime API limits safely', workPackages: [{ id: 'limits-work', title: 'Implement runtime limits fixture behavior', requirements, dependsOn: [] }] }
  });
  const missionFile = path.relative(project, mission.file);
  initializeRuntime({ missionFile, projectDir: project });
  return { project, missionFile };
}

const OPERATOR = 'fixture-limits-operator-1';
const OPERATOR_TWO = 'fixture-limits-operator-2';
const REVIEWER = 'fixture-limits-reviewer-1';

async function startServer(t, options = {}) {
  const fixture = runtimeFixture(t);
  const { server } = createRuntimeServer({
    missionFile: fixture.missionFile,
    projectDir: fixture.project,
    identities: {
      [OPERATOR]: { role: 'operator', id: 'local-operator' },
      [OPERATOR_TWO]: { role: 'operator', id: 'local-operator-two' },
      [REVIEWER]: { role: 'reviewer', id: 'reviewer-beta' }
    },
    ...options
  });
  const sockets = new Set();
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  const address = await listenRuntimeServer(server, { host: '127.0.0.1', port: 0 });
  return { server, port: address.port };
}

function raw({ port, method = 'GET', pathname = '/studio', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, method, path: pathname, headers }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (part) => { text += part; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: text }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

function status({ port, token = OPERATOR, headers = {} }) {
  const payload = JSON.stringify({ schemaVersion: 1, requestId: 'limits-0001', method: 'status', params: {} });
  return raw({ port, method: 'POST', pathname: '/v1/runtime', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), authorization: `Bearer ${token}`, ...headers }, body: payload })
    .then((result) => ({ ...result, json: result.body ? JSON.parse(result.body) : null }));
}

/** Open an SSE stream; resolves once headers arrive. Non-200 responses are fully read. */
function openStream({ port, token }) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, method: 'GET', path: '/v1/runtime/stream', headers: { authorization: `Bearer ${token}` } }, (response) => {
      if (response.statusCode !== 200) {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (part) => { text += part; });
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, json: JSON.parse(text), close() {} }));
        return;
      }
      const ended = new Promise((done) => { response.on('end', done); response.on('close', done); });
      response.resume();
      resolve({ status: 200, ended, close: () => request.destroy() });
    });
    request.on('error', reject);
    request.end();
  });
}

async function until(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

test('Runtime API caps concurrent SSE streams per identity and globally, and releases slots on close', async (t) => {
  const { port } = await startServer(t, { streamLimits: { maxStreams: 6, maxStreamsPerActor: 3 } });
  const open = [];
  t.after(() => { for (const stream of open) stream.close(); });

  for (let index = 0; index < 3; index += 1) {
    const stream = await openStream({ port, token: OPERATOR });
    assert.equal(stream.status, 200);
    open.push(stream);
  }
  const overActor = await openStream({ port, token: OPERATOR });
  assert.equal(overActor.status, 429, 'a fourth stream for the same identity is refused');
  assert.equal(overActor.json.ok, false);
  assert.equal(overActor.json.error.code, 'RUNTIME_STREAM_LIMIT');
  assert.equal(overActor.headers['content-type'], 'application/json; charset=utf-8');
  assert.ok(overActor.headers['retry-after']);

  for (let index = 0; index < 3; index += 1) {
    const stream = await openStream({ port, token: REVIEWER });
    assert.equal(stream.status, 200, 'another identity still has its own budget');
    open.push(stream);
  }
  const overGlobal = await openStream({ port, token: OPERATOR_TWO });
  assert.equal(overGlobal.status, 429, 'the global stream budget is shared across identities');
  assert.equal(overGlobal.json.error.code, 'RUNTIME_STREAM_LIMIT');

  open.shift().close();
  assert.ok(await until(async () => {
    const retry = await openStream({ port, token: OPERATOR });
    if (retry.status === 200) { open.push(retry); return true; }
    return false;
  }), 'a closed stream frees its slot');

  // Ordinary JSON requests are not affected by the stream budget.
  const plain = await status({ port, token: OPERATOR });
  assert.equal(plain.status, 200);
});

test('Runtime API default stream budget is bounded even when the identity is unchanged', async (t) => {
  const { port } = await startServer(t);
  const open = [];
  t.after(() => { for (const stream of open) stream.close(); });
  let refused = null;
  for (let index = 0; index < 20 && !refused; index += 1) {
    const stream = await openStream({ port, token: OPERATOR });
    if (stream.status === 200) open.push(stream); else refused = stream;
  }
  assert.ok(refused, 'an unbounded number of streams must not be accepted');
  assert.equal(refused.status, 429);
  assert.ok(open.length <= 4, `per-identity default is at most 4, got ${open.length}`);
});

test('Runtime API ends an SSE stream at its maximum lifetime and frees the slot', async (t) => {
  const { port } = await startServer(t, { streamLimits: { maxStreams: 1, maxStreamsPerActor: 1, maxLifetimeMs: 200 } });
  const first = await openStream({ port, token: OPERATOR });
  t.after(() => first.close());
  assert.equal(first.status, 200);
  const result = await Promise.race([first.ended.then(() => 'ended'), new Promise((resolve) => setTimeout(() => resolve('still-open'), 3000))]);
  assert.equal(result, 'ended');
  const second = await openStream({ port, token: OPERATOR });
  t.after(() => second.close());
  assert.equal(second.status, 200);
});

test('Runtime API rejects a Host header that is not its bound loopback authority (DNS rebinding)', async (t) => {
  const { port } = await startServer(t);
  for (const host of ['attacker.example', `attacker.example:${port}`, `127.0.0.1:${port + 1 > 65535 ? port - 1 : port + 1}`, `[::1]:${port}`, `0.0.0.0:${port}`]) {
    const page = await raw({ port, headers: { host } });
    assert.equal(page.status, 421, `Studio page refuses Host ${host}`);
    assert.equal(JSON.parse(page.body).error.code, 'RUNTIME_HOST_FORBIDDEN');
    const api = await status({ port, headers: { host } });
    assert.equal(api.status, 421, `API refuses Host ${host}`);
    assert.equal(api.json.error.code, 'RUNTIME_HOST_FORBIDDEN');
  }
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `LOCALHOST:${port}`]) {
    assert.equal((await raw({ port, headers: { host } })).status, 200, `Studio page serves Host ${host}`);
    assert.equal((await status({ port, headers: { host } })).status, 200, `API serves Host ${host}`);
  }
});

test('Runtime API CORS allows only its own Studio origin plus explicitly configured loopback origins', async (t) => {
  assert.throws(() => createRuntimeServer({ missionFile: 'm.json', allowedOrigins: ['https://attacker.example'] }), /allowedOrigins/);
  assert.throws(() => createRuntimeServer({ missionFile: 'm.json', allowedOrigins: ['http://127.0.0.1:9/path'] }), /allowedOrigins/);
  const configured = 'http://localhost:5173';
  const { port } = await startServer(t, { allowedOrigins: [configured] });
  const otherPort = port === 65535 ? port - 1 : port + 1;

  for (const origin of [`http://127.0.0.1:${otherPort}`, `http://localhost:${otherPort}`, 'http://localhost', `https://127.0.0.1:${port}`, `http://[::1]:${port}`, 'null', 'https://attacker.example']) {
    const api = await status({ port, headers: { origin } });
    assert.equal(api.status, 403, `API refuses Origin ${origin}`);
    assert.equal(api.json.error.code, 'RUNTIME_ORIGIN_FORBIDDEN');
    const preflight = await raw({ port, method: 'OPTIONS', pathname: '/v1/runtime', headers: { origin } });
    assert.equal(preflight.status, 403, `preflight refuses Origin ${origin}`);
    assert.equal(preflight.headers['access-control-allow-origin'], undefined);
  }
  for (const origin of [`http://127.0.0.1:${port}`, `http://localhost:${port}`, configured]) {
    const api = await status({ port, headers: { origin } });
    assert.equal(api.status, 200, `API serves Origin ${origin}`);
    assert.equal(api.headers['access-control-allow-origin'], origin);
    const preflight = await raw({ port, method: 'OPTIONS', pathname: '/v1/runtime', headers: { origin } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], origin);
  }
});

test('runtime-client and the VS Code inspector still reach the hardened server over localhost and 127.0.0.1', async (t) => {
  const { port } = await startServer(t);
  for (const base of [`http://127.0.0.1:${port}`, `http://localhost:${port}`]) {
    const client = createRuntimeClient({ endpoint: base, token: OPERATOR });
    const result = await client.request('status', {}, { requestId: 'limits-client-0001' });
    assert.ok(result && typeof result === 'object');
    const url = extension.loopbackStudioUrl(`${base}/studio`);
    assert.ok(url);
    const inspected = await extension.runtimeStatus(extension.runtimeEndpoint(url), OPERATOR);
    assert.ok(inspected && typeof inspected === 'object');
  }
});
