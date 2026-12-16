/**
 * Agent tool-call transcripts (ADR 0011, roadmap 3.3).
 *
 * Every tool call an autonomous implementer makes is appended to a JSONL
 * transcript inside its sandboxed workspace. Each line carries content
 * digests (never raw secrets) plus an `entryDigest`; a final `transcriptDigest`
 * covers every entry digest in order. The digest is copied into the Runtime
 * agent-run receipt, the delivery candidate, and `.vld/evidence/evidence.jsonl`
 * so the exact tool sequence behind a change is verifiable after the fact.
 */

import { createHash } from 'node:crypto';
import { closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function digest(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
}

/** Canonical form of a transcript entry (excludes `entryDigest` itself). */
export function canonicalTranscriptEntry(entry) {
  return JSON.stringify({
    seq: Number(entry.seq),
    at: String(entry.at ?? ''),
    type: String(entry.type ?? 'tool'),
    tool: String(entry.tool ?? ''),
    argsDigest: String(entry.argsDigest ?? ''),
    resultDigest: String(entry.resultDigest ?? ''),
    ok: entry.ok !== false,
    ...(entry.durationMs !== undefined ? { durationMs: Number(entry.durationMs) } : {})
  });
}

export function transcriptEntryDigest(entry) {
  return digest(canonicalTranscriptEntry(entry));
}

/** Digest over the ordered entry digests — the value recorded in evidence. */
export function computeTranscriptDigest(entries) {
  const hash = createHash('sha256');
  for (const entry of entries) hash.update(`${transcriptEntryDigest(entry)}\n`);
  return hash.digest('hex');
}

/**
 * Verify a transcript (JSONL text or parsed lines) end to end:
 * every entry digest recomputes and the summary's transcriptDigest matches.
 */
export function verifyAgentTranscript(source, { expectedDigest = null } = {}) {
  const text = Array.isArray(source) ? source.join('\n') : String(source ?? '');
  const errors = [];
  const entries = [];
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  for (let i = 0; i < lines.length; i += 1) {
    let parsed;
    try {
      parsed = JSON.parse(lines[i]);
    } catch {
      errors.push(`line ${i + 1}: not valid JSON`);
      continue;
    }
    if (parsed.type === 'summary') {
      if (parsed.transcriptDigest !== computeTranscriptDigest(entries)) {
        errors.push(`line ${i + 1}: summary transcriptDigest does not match entries`);
      }
      if (expectedDigest !== null && parsed.transcriptDigest !== expectedDigest) {
        errors.push(`line ${i + 1}: summary transcriptDigest does not match expected digest`);
      }
      continue;
    }
    if (parsed.entryDigest !== transcriptEntryDigest(parsed)) {
      errors.push(`line ${i + 1}: entryDigest mismatch (transcript tampered)`);
    }
    entries.push(parsed);
  }
  if (!entries.length) errors.push('transcript contains no tool entries');
  const digestValue = computeTranscriptDigest(entries);
  if (expectedDigest !== null && !lines.some((line) => line.includes('"summary"')) && digestValue !== expectedDigest) {
    errors.push('transcript digest does not match expected digest');
  }
  return { ok: errors.length === 0, errors, entries, digest: digestValue };
}

/** Convenience: verify a transcript file from disk. */
export function verifyAgentTranscriptFile(file, options = {}) {
  return verifyAgentTranscript(readFileSync(file, 'utf8'), options);
}

/** Per-file caps for harvested transcript artifacts (agent-controlled input). */
export const TRANSCRIPT_HARVEST_LIMITS = Object.freeze({
  '.jsonl': 16 * 1024 * 1024,
  '.summary.json': 1024 * 1024
});
const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function isRealDirectory(dir) {
  try {
    const st = lstatSync(dir);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Move an agent's transcript artifacts out of its workspace into the project's
 * `.vld/agent-transcripts/` store. The workspace must stay deliverable-clean
 * (resource-claim gates and candidate submission treat stray files as scope
 * violations), while the transcript itself is preserved as durable evidence.
 *
 * The source directory is agent-controlled, so nothing is renamed across the
 * trust boundary: only the two expected filenames for `runId` are considered,
 * every directory from `root` (default: the parent of `from`) down to `from`
 * must be a real directory (no symlinked `.vld` / `agent-transcripts`), each
 * file must be a regular single-link file (no symlink, hardlink, FIFO or
 * device) within `TRANSCRIPT_HARVEST_LIMITS`, opened with `O_NOFOLLOW`, and its
 * bytes are copied into a fresh host-owned file. Rejected entries are unlinked
 * from the workspace (never followed) and reported on `result.rejected`.
 */
export function harvestTranscripts({ from, to, runId, root = null }) {
  const moved = [];
  moved.rejected = [];
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId) || runId.includes('..')) {
    throw Object.assign(new Error(`invalid transcript run id "${String(runId).slice(0, 64)}"`), { code: 'AGENT_TRANSCRIPT_INVALID' });
  }
  const fromAbs = path.resolve(from);
  const rootAbs = path.resolve(root ?? path.dirname(fromAbs));
  const rel = path.relative(rootAbs, fromAbs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw Object.assign(new Error('transcript source must lie inside its root'), { code: 'AGENT_TRANSCRIPT_INVALID' });
  }
  // Walk root -> from with lstat; any symlinked or non-directory component aborts.
  let cursor = rootAbs;
  if (!isRealDirectory(cursor)) return moved;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    if (!existsSync(cursor) && !isSymlink(cursor)) return moved;
    if (!isRealDirectory(cursor)) {
      moved.rejected.push({ path: cursor, reason: 'transcript directory is not a real directory' });
      return moved;
    }
  }

  for (const [suffix, maxBytes] of Object.entries(TRANSCRIPT_HARVEST_LIMITS)) {
    const src = path.join(fromAbs, `${runId}${suffix}`);
    let st;
    try { st = lstatSync(src); } catch { continue; }
    const reason = st.isSymbolicLink()
      ? 'symbolic link'
      : !st.isFile()
        ? 'not a regular file'
        : st.nlink !== 1
          ? 'hard-linked file'
          : st.size > maxBytes
            ? `larger than ${maxBytes} bytes`
            : null;
    if (reason) {
      moved.rejected.push({ path: src, reason });
      try { unlinkSync(src); } catch {}
      continue;
    }
    let data;
    let fd = null;
    try {
      fd = openSync(src, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
      const fst = fstatSync(fd);
      if (!fst.isFile() || fst.nlink !== 1 || fst.size > maxBytes || fst.ino !== st.ino || fst.dev !== st.dev) {
        throw new Error('transcript file changed while harvesting');
      }
      const buf = Buffer.alloc(fst.size);
      let off = 0;
      while (off < buf.length) {
        const n = readSync(fd, buf, off, buf.length - off, off);
        if (n === 0) break;
        off += n;
      }
      data = buf.subarray(0, off);
    } catch (error) {
      moved.rejected.push({ path: src, reason: String(error?.message ?? error) });
      if (fd !== null) { try { closeSync(fd); } catch {} fd = null; }
      try { unlinkSync(src); } catch {}
      continue;
    } finally {
      if (fd !== null) closeSync(fd);
    }
    mkdirSync(to, { recursive: true });
    const dest = path.join(to, `${runId}${suffix}`);
    const tmp = `${dest}.${process.pid}.tmp`;
    writeFileSync(tmp, data, { flag: 'w', mode: 0o600 });
    renameSync(tmp, dest);
    unlinkSync(src);
    moved.push(dest);
  }
  return moved;
}

function isSymlink(p) {
  try { return lstatSync(p).isSymbolicLink(); } catch { return false; }
}
