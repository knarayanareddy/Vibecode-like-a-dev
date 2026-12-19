import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { derive } from './derive.mjs';
import { enforcementFiles } from '../enforcement.mjs';
import { ensureSafeManagedDirectory, extensionError, safeManagedFile, writeManagedFileAtomic } from '../extension-utils.mjs';
import {
  agentsMd,
  agentHandoff,
  architecture,
  constitution,
  contracts,
  deliveryPlan,
  domainModel,
  manifest,
  productBrief,
  singleFileSpec,
  verification
} from './docs.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES = path.resolve(HERE, '..', '..', 'templates');

/** Canonical order. Also the read order documented in the constitution. */
const FULL_PACKET = [
  ['00-constitution.md', constitution],
  ['01-product-brief.md', productBrief],
  ['02-domain-model.md', domainModel],
  ['03-architecture.md', architecture],
  ['04-contracts.md', contracts],
  ['05-verification.md', verification],
  ['06-delivery-plan.md', deliveryPlan],
  ['07-agent-handoff.md', agentHandoff]
];

function packetPlan(plan) {
  if (plan.profile?.discoverability?.enabled !== false) return plan;
  const skipped = plan.skipped.filter((entry) => entry.id !== 'product.public-web-discoverability');
  return { ...plan, skipped, stats: { ...plan.stats, skipped: skipped.length } };
}

/**
 * Where the packet will live, as a repo-relative POSIX path with no trailing
 * slash. Every generated command and every "read this file first" instruction
 * has to name the directory the author actually chose: `compile -o docs/spec`
 * used to emit `node specs/spec-check.mjs`, so an agent following the packet
 * verbatim ran a command against a path that does not exist.
 */
/**
 * The repository a path belongs to: the nearest ancestor holding `.git` (a directory,
 * or the file a linked worktree uses). Packet commands run from there, so labels are
 * relative to it and independent of the caller's working directory.
 */
export function findProjectRoot(start) {
  let current = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/** `target` relative to `base` with forward slashes, or null when outside it. */
export function relativeInside(base, target) {
  if (!base) return null;
  const relative = path.relative(base, path.resolve(target));
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return (relative === '' ? '.' : relative).split(path.sep).join('/');
}

export function packetDirLabel(outDir, override) {
  // Callers that compile into a throwaway directory (packet-sync, tests) still
  // need the *committed* path in the text, so the label is overridable.
  if (typeof override === 'string' && override.trim() !== '') return override.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!outDir) return 'specs';
  // Rule 1: a packet inside a repository is labelled relative to that repository's
  // root, so the bytes do not depend on where the command was run from or whether
  // the path was typed absolute.
  const fromRoot = relativeInside(findProjectRoot(path.dirname(path.resolve(outDir))), outDir);
  if (fromRoot) return fromRoot.replace(/\/+$/, '');
  const absolute = path.resolve(outDir).split(path.sep).join('/');
  const relative = path.relative(process.cwd(), path.resolve(outDir)).split(path.sep).join('/');
  // Outside any repository fall back to the working directory, or the absolute
  // path when the packet is outside it too: correct, and visibly unusual.
  const label = relative.startsWith('..') ? absolute : relative === '' ? '.' : relative;
  return label.replace(/\\/g, '/').replace(/\/+$/, '');
}

/**
 * BLK-3: which files an agent must load is a design choice, not a constant.
 *
 * The full packet is built for a reader who wants the reasoning: nine documents,
 * every acceptance criterion, every gate mechanism. The lean packet is built for a
 * model paying for every token: the entry point, the requirements as data, and the
 * checkers that can fail. Nothing is deleted from what the requirements *say*; the
 * prose around them is what the lean arm leaves out.
 */
export function renderPacket(plan, outDir, { packetDir, lean = false } = {}) {
  // An explicit `enabled: false` remains visible to `vld plan`, but an opt-out
  // must not alter the emitted packet relative to a profile where the opt-in is absent.
  const emitted = packetPlan(plan);
  const d = derive(emitted, { packetDir: packetDirLabel(outDir, packetDir) });
  const files = new Map();

  if (lean) {
    // The lean packet is the entry point, the manifest, and the checkers that can
    // fail. AGENTS.md already carries the requirements, the gates, the commands and
    // the rules; spec.json carries the criteria an automated check reads.
    files.set('spec.json', manifest(emitted, d, { lean: true }));
    files.set('AGENTS.md', agentsMd(emitted, d, { lean: true }));
  } else if (emitted.packet === 'single-file') {
    files.set('spec.md', singleFileSpec(emitted, d));
  } else {
    for (const [name, build] of FULL_PACKET) {
      files.set(name, build(emitted, d));
    }
  }

  if (!lean) {
    files.set('spec.json', manifest(emitted, d));
    files.set('AGENTS.md', agentsMd(emitted, d));
  }

  if (!lean && emitted.ruleLint) {
    files.set('rule-lint.json', `${JSON.stringify(emitted.ruleLint, null, 2)}\n`);
  }

  const checker = path.join(TEMPLATES, 'spec-check.mjs');
  if (existsSync(checker)) {
    files.set('spec-check.mjs', readFileSync(checker, 'utf8'));
  }

  // One runnable mechanism per gate, plus the config fragments for the gates whose
  // real check belongs to another tool. Written under `enforcement/` so the packet's
  // top level stays the readable part.
  for (const [name, content] of enforcementFiles(emitted)) files.set(name, content);

  return { files, derived: d };
}

/**
 * Progress persistence.
 *
 * A packet is regenerated whenever policy or the profile changes. Wiping the
 * record of what has been implemented would make the tool unusable on a project
 * older than one release: every recompile would claim nothing was ever done.
 * So `status` and the anchor of a proven requirement survive a recompile,
 * matched by requirement key. Everything else is regenerated, because everything
 * else is the product of policy.
 */
function carryForwardProgress(target, files) {
  const specPath = safeManagedFile(target, 'spec.json', 'packet progress manifest');
  if (!existsSync(specPath)) return { carried: 0, removed: [] };

  let previous;
  try {
    previous = JSON.parse(readFileSync(specPath, 'utf8'));
  } catch {
    return { carried: 0, removed: [] };
  }

  const byKey = new Map((previous.requirements ?? []).map((requirement) => [requirement.key, requirement]));
  const next = JSON.parse(files.get('spec.json'));
  const carried = [];

  for (const requirement of next.requirements) {
    const old = byKey.get(requirement.key);
    if (!old) continue;
    if (old.status === 'done' || old.status === 'blocked') {
      requirement.status = old.status;
      if (old.anchor) requirement.anchor = old.anchor;
      carried.push({ id: requirement.id, key: requirement.key, status: old.status });
    }
  }

  const removed = [...byKey.keys()].filter((key) => !next.requirements.some((requirement) => requirement.key === key));

  // History records a recompile that actually changed something. A recompile with
  // nothing to carry is not an event, and writing an empty record into the packet
  // would make an unchanged recompile differ from a fresh compile — which breaks
  // the "same profile, same packet" guarantee that the sync check depends on.
  if (carried.length > 0 || removed.length > 0) {
    next.history = { carriedForward: carried.length, dropped: removed };
  } else {
    delete next.history;
  }

  files.set('spec.json', `${JSON.stringify(next, null, 2)}\n`);
  return { carried: carried.length, carriedDetail: carried, removed };
}

function ensureSafeOutputRoot(outDir) {
  let target = path.resolve(outDir);
  // macOS exposes its user temporary directories through a /var alias whose
  // early path component is itself a system symlink. Treat the OS-selected temp
  // directory as a trusted anchor, then still inspect every requested descendant.
  // This does not permit a user-created link inside the output path.
  const temporary = path.resolve(os.tmpdir());
  const tempRelative = path.relative(temporary, target);
  if (tempRelative === '' || (!tempRelative.startsWith(`..${path.sep}`) && tempRelative !== '..' && !path.isAbsolute(tempRelative))) {
    try { target = path.resolve(realpathSync(temporary), tempRelative); } catch {}
  }
  const parsed = path.parse(target);
  let cursor = parsed.root;
  const parts = target.slice(parsed.root.length).split(path.sep).filter(Boolean);
  for (let index = 0; index < parts.length; index += 1) {
    cursor = path.join(cursor, parts[index]);
    let stats = null;
    try { stats = lstatSync(cursor); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    if (stats) {
      if (stats.isSymbolicLink()) throw extensionError('packet output may not traverse a symbolic link', 'UNSAFE_PACKET_OUTPUT');
      if (!stats.isDirectory()) {
        if (index === parts.length - 1) {
          const error = new Error(`${target} exists and is not a directory. Pass a directory path, or remove the file.`);
          error.code = 'OUTPUT_NOT_DIRECTORY';
          throw error;
        }
        throw extensionError('packet output has a non-directory parent', 'UNSAFE_PACKET_OUTPUT');
      }
      continue;
    }
    try { mkdirSync(cursor); } catch (error) { if (error?.code !== 'EEXIST') throw error; }
    const created = lstatSync(cursor);
    if (created.isSymbolicLink() || !created.isDirectory()) throw extensionError('packet output was replaced by an unsafe filesystem node', 'UNSAFE_PACKET_OUTPUT');
  }
  return target;
}

export function emitPacket(plan, outDir, { force = false, packetDir, lean = false } = {}) {
  const { files, derived } = renderPacket(plan, outDir, { packetDir, lean });
  const target = ensureSafeOutputRoot(outDir);

  if (existsSync(target) && !force) {
    const contents = readdirSyncSafe(target);
    if (contents.length > 0) {
      const error = new Error(
        `Refusing to overwrite ${target}: it already contains ${contents.length} file(s) (${contents.slice(0, 3).join(', ')}). Pass --force to regenerate.`
      );
      error.code = 'OUTPUT_NOT_EMPTY';
      throw error;
    }
  }

  const progress = carryForwardProgress(target, files);

  const written = [];
  let totalLines = 0;
  for (const [name, content] of files) {
    const parent = path.dirname(name);
    ensureSafeManagedDirectory(target, parent === '.' ? '' : parent, 'packet output directory');
    writeManagedFileAtomic(target, name, content, { label: 'packet output file' });
    const lines = content.split('\n').length;
    totalLines += lines;
    written.push({ name, lines });
  }

  return { outDir: target, written, totalLines, derived, progress };
}

function readdirSyncSafe(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
