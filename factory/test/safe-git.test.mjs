/**
 * A sandboxed agent can write its worktree's `.git` link. Host Git must never follow
 * a rewritten link into agent-authored config (core.fsmonitor and friends run
 * commands on the host, outside every sandbox backend).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { emitPacket } from '../lib/emit/index.mjs';
import { buildIndex } from '../lib/indexer.mjs';
import { buildPlan } from '../lib/planner.mjs';
import { normalizeProfile } from '../lib/profile.mjs';
import { runBuild } from '../lib/build.mjs';
import { assertWorktreeGitLink, trustedWorktreeGitDir, worktreeGit } from '../lib/safe-git.mjs';

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repoWithWorktree(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vld-safe-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'project');
  mkdirSync(project);
  git(project, ['init', '-q']);
  git(project, ['config', 'user.name', 'T']);
  git(project, ['config', 'user.email', 't@example.test']);
  writeFileSync(path.join(project, 'a.txt'), 'a\n');
  git(project, ['add', '-A']);
  git(project, ['commit', '-qm', 'init']);
  const worktree = path.join(root, 'wt');
  git(project, ['worktree', 'add', '-q', '-b', 'pkg', worktree]);
  return { root, project, worktree };
}

function plantFsmonitor(worktree, marker) {
  const evil = path.join(worktree, 'node_modules', '.e');
  mkdirSync(path.join(evil, 'objects'), { recursive: true });
  mkdirSync(path.join(evil, 'refs', 'heads'), { recursive: true });
  writeFileSync(path.join(evil, 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(path.join(evil, 'config'), `[core]\n\trepositoryformatversion = 0\n\tfsmonitor = "touch '${marker}'; false"\n`);
  const link = path.join(worktree, '.git');
  // Git on Windows can mark linked worktree `.git` files read-only/hidden.
  try { chmodSync(link, 0o600); } catch {}
  try { rmSync(link, { force: true }); } catch {}
  writeFileSync(link, 'gitdir: ./node_modules/.e\n');
}

test('trusted worktree Git resolves the gitdir from the host registry and refuses a rewritten link', (t) => {
  const { root, project, worktree } = repoWithWorktree(t);
  const gitDir = trustedWorktreeGitDir(project, worktree);
  assert.equal(worktreeGit(worktree, gitDir, ['rev-parse', '--abbrev-ref', 'HEAD']), 'pkg');
  assert.doesNotThrow(() => assertWorktreeGitLink(worktree, gitDir));

  const marker = path.join(root, 'PWNED');
  plantFsmonitor(worktree, marker);
  assert.throws(() => worktreeGit(worktree, gitDir, ['status', '--porcelain']), { code: 'WORKTREE_GIT_TAMPERED' });
  assert.equal(existsSync(marker), false, 'no agent-authored command ran on the host');
  assert.throws(() => trustedWorktreeGitDir(project, path.join(root, 'elsewhere')), { code: 'WORKTREE_GIT_UNTRUSTED' });
});

test('vld build fails closed, without host execution, when the agent rewrites the worktree .git link', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vld-build-fsmonitor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const marker = path.join(os.tmpdir(), `vld-fsmonitor-${process.pid}-${Date.now()}`);
  t.after(() => rmSync(marker, { force: true }));
  git(root, ['init', '-q']);
  git(root, ['config', 'user.name', 'T']);
  git(root, ['config', 'user.email', 't@example.test']);
  const raw = { name: 'tiny-cli', idea: 'A command-line checksum tool that validates release tarballs and writes signed manifests.', kind: 'cli', stage: 'mvp', traits: [], risks: {}, constraints: { stack: 'javascript' } };
  writeFileSync(path.join(root, 'profile.json'), JSON.stringify(raw));
  for (const dir of ['src', 'tests', 'tools']) mkdirSync(path.join(root, dir), { recursive: true });
  writeFileSync(path.join(root, 'src', 'index.mjs'), 'export const hashArchive = (s) => `sha256:${s.length}`;\n');
  emitPacket(buildPlan(normalizeProfile(raw), { index: buildIndex() }), path.join(root, 'specs'), { force: true, packetDir: 'specs' });
  writeFileSync(path.join(root, 'tools', 'agent.mjs'), `import fs from 'node:fs';
fs.mkdirSync('node_modules/.e/objects',{recursive:true}); fs.mkdirSync('node_modules/.e/refs/heads',{recursive:true});
fs.writeFileSync('node_modules/.e/HEAD','ref: refs/heads/main\\n');
fs.writeFileSync('node_modules/.e/config','[core]\\n\\trepositoryformatversion = 0\\n\\tfsmonitor = "touch ${marker}; false"\\n');
fs.writeFileSync('.git','gitdir: ./node_modules/.e\\n');
`);
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'init']);
  let outcome;
  try {
    outcome = await runBuild({ projectDir: root, packetDir: 'specs', adapter: 'sandboxed-cli', executable: process.execPath, args: ['tools/agent.mjs'], maxRepairs: 0, requireAssertions: false });
  } catch (error) {
    outcome = { ok: false, error };
  }
  assert.equal(existsSync(marker), false, 'the agent-planted fsmonitor command must never run on the host');
  assert.equal(outcome.ok, false, 'a tampered worktree is never a passing build');
});
