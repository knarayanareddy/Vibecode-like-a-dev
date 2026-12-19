/**
 * The shipped examples are the first profiles users copy and run. They must pass
 * the same strict compiler checks the CLI applies to real profiles, not only the
 * advisory path used by the stress report.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = path.join(ROOT, 'factory', 'cli.mjs');
const IDEAS = path.join(ROOT, 'examples', 'ideas');

test('every example idea compiles in strict mode', (t) => {
  const out = mkdtempSync(path.join(os.tmpdir(), 'vld-ideas-strict-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const files = readdirSync(IDEAS)
    .filter((file) => file.endsWith('.json') && file !== 'expected.json')
    .sort();
  assert.ok(files.length > 0, 'examples/ideas must contain profile files');

  const failures = [];
  for (const file of files) {
    const slug = file.replace(/\.json$/, '');
    const result = spawnSync(
      process.execPath,
      [CLI, 'compile', path.join(IDEAS, file), '-o', path.join(out, slug), '--strict'],
      { cwd: ROOT, encoding: 'utf8' }
    );
    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || '').trim().split('\n').slice(-5).join(' ');
      failures.push(`${file}: ${detail}`);
    }
  }

  assert.deepEqual(failures, [], `strict compile failed for example ideas:\n${failures.join('\n')}`);
});
