/**
 * Host-side Git for worktrees an agent has been allowed to write.
 *
 * A linked worktree's `.git` is a plain file inside the workspace mount, so a
 * sandboxed agent can repoint it at a directory it wrote (`gitdir: ./x`) whose
 * `config` sets `core.fsmonitor`, `core.hooksPath`, `diff.external` or filter
 * drivers. Any later `git status`/`add`/`commit` the *host* runs with `-C <worktree>`
 * would then execute agent-chosen commands outside the sandbox.
 *
 * Every host Git call on such a worktree therefore:
 *   1. resolves the worktree's Git directory from the host repository's own
 *      `<common-dir>/worktrees/<id>/gitdir` records (never from the workspace file),
 *   2. refuses to run when the workspace `.git` link no longer points there, and
 *   3. passes `--git-dir`/`--work-tree` explicitly with exec-capable settings
 *      overridden on the command line (which outranks every config file).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extensionError } from './extension-utils.mjs';

const HARDENING = [
  '-c', 'core.fsmonitor=false',
  '-c', `core.hooksPath=${os.devNull}`,
  '-c', 'core.sshCommand=',
  '-c', 'protocol.ext.allow=never',
  '-c', 'commit.gpgSign=false',
  '-c', 'tag.gpgSign=false'
];

function real(target) {
  try {
    // On Windows, realpathSync.native expands 8.3 short paths (e.g. RUNNER~1)
    // to match the long paths Git writes into <common-dir>/worktrees/*/gitdir.
    return (realpathSync.native ?? realpathSync)(target);
  } catch {
    try {
      return realpathSync(target);
    } catch {
      return path.resolve(target);
    }
  }
}

function samePath(a, b) {
  const left = real(a);
  const right = real(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** The common Git directory of the host project, resolved from the project (trusted). */
function commonGitDir(project) {
  const out = execFileSync('git', ['-C', project, ...HARDENING, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
  return out;
}

/**
 * Find the Git directory the host created for `worktree`, using only files under the
 * host repository's common directory. Throws WORKTREE_GIT_UNTRUSTED when none matches.
 */
export function trustedWorktreeGitDir(project, worktree) {
  const common = commonGitDir(project);
  const expectedLink = path.join(real(worktree), '.git');
  const registry = path.join(common, 'worktrees');
  if (existsSync(registry)) {
    for (const id of readdirSync(registry)) {
      const record = path.join(registry, id, 'gitdir');
      if (!existsSync(record)) continue;
      const pointsTo = readFileSync(record, 'utf8').trim();
      if (samePath(pointsTo, expectedLink)) return path.join(registry, id);
    }
  }
  throw extensionError(`worktree ${worktree} is not a registered worktree of ${project}`, 'WORKTREE_GIT_UNTRUSTED');
}

/** Fail closed when the workspace `.git` link was rewritten after allocation. */
export function assertWorktreeGitLink(worktree, gitDir) {
  const link = path.join(worktree, '.git');
  let content = '';
  try {
    content = readFileSync(link, 'utf8');
  } catch {
    throw extensionError(`worktree ${worktree} has no readable .git link; it was altered`, 'WORKTREE_GIT_TAMPERED');
  }
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(content);
  const target = match ? path.resolve(worktree, match[1]) : null;
  if (!target || !samePath(target, gitDir)) {
    throw extensionError(`worktree ${worktree} .git link was rewritten to ${match?.[1] ?? '(invalid)'}`, 'WORKTREE_GIT_TAMPERED');
  }
}

/**
 * Run Git on an agent-writable worktree without honouring anything the agent wrote
 * into its Git link. `gitDir` must come from trustedWorktreeGitDir.
 */
export function worktreeGit(worktree, gitDir, args, { encoding = 'utf8', stdio = ['ignore', 'pipe', 'pipe'] } = {}) {
  assertWorktreeGitLink(worktree, gitDir);
  const out = execFileSync('git', [...HARDENING, `--git-dir=${gitDir}`, `--work-tree=${worktree}`, ...args], {
    cwd: worktree,
    encoding,
    stdio
  });
  return typeof out === 'string' ? out.trim() : out;
}

export const GIT_HARDENING_ARGS = Object.freeze([...HARDENING]);
