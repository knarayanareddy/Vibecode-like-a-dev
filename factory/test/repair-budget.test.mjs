import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRepairLoop } from '../lib/repair.mjs';

const failing = { ok: false, drift: { errors: ['REQ-002 has no test anchor'] } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('repair budget: an attempt that overruns budgetMs is a budget halt, not converged', async () => {
  let repaired = false;
  const seen = [];
  const result = await runRepairLoop({
    packageId: 'pkg-core',
    maxRepairs: 2,
    budgetMs: 150,
    verify: async () => (repaired ? { ok: true } : failing),
    // A repair agent that ignores its abort signal and overspends the budget.
    repair: async ({ remainingMs, signal }) => {
      seen.push({ remainingMs, hasSignal: signal instanceof AbortSignal });
      await sleep(400);
      repaired = true;
      return { usage: null };
    }
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].hasSignal, true, 'each attempt receives an abort signal bound to the remaining budget');
  assert.ok(seen[0].remainingMs > 0 && seen[0].remainingMs <= 150, 'each attempt is limited to the remaining budget');
  assert.equal(result.ok, false);
  assert.equal(result.outcome, 'budget-exhausted');
  assert.equal(result.repairsUsed, 1);
  assert.ok(result.durationMs >= 150);
  assert.equal(result.ledger.at(-1).phase, 'repair-over-budget');
});

test('repair budget: the per-attempt signal aborts once the remaining budget elapses', async () => {
  let abortedAfterMs = null;
  const result = await runRepairLoop({
    packageId: 'pkg-core',
    maxRepairs: 1,
    budgetMs: 120,
    verify: async () => failing,
    repair: async ({ signal }) => {
      const started = performance.now();
      await new Promise((resolve) => {
        if (signal.aborted) resolve();
        signal.addEventListener('abort', resolve, { once: true });
        setTimeout(resolve, 5_000).unref();
      });
      abortedAfterMs = performance.now() - started;
      // Let the clock pass the deadline before returning, independent of timer jitter.
      await sleep(10);
      return {};
    }
  });
  assert.ok(abortedAfterMs !== null && abortedAfterMs < 2_000, `signal aborted at the budget deadline (${abortedAfterMs}ms)`);
  assert.ok(abortedAfterMs >= 100, `signal did not abort before the budget elapsed (${abortedAfterMs}ms)`);
  assert.equal(result.outcome, 'budget-exhausted');
});

test('repair budget: a final attempt that overspends the cost ceiling is not converged', async () => {
  let repaired = false;
  const result = await runRepairLoop({
    packageId: 'pkg-core',
    maxRepairs: 1,
    budget: { maxCostUsd: 1 },
    verify: async () => (repaired ? { ok: true } : failing),
    repair: async () => {
      repaired = true;
      return { usage: { totalTokens: 5000, costUsd: 4 } };
    }
  });
  assert.equal(result.ok, false);
  assert.equal(result.outcome, 'cost-ceiling');
  assert.equal(result.escalated, true);
  assert.equal(result.repairsUsed, 1);
  assert.equal(result.usage.costUsd, 4);
});

test('repair budget: an initial run already past the cost ceiling is not passed-initial', async () => {
  const result = await runRepairLoop({
    packageId: 'pkg-core',
    maxRepairs: 1,
    budget: { maxTokens: 100 },
    initialUsage: { totalTokens: 1000, costUsd: 0 },
    verify: async () => ({ ok: true }),
    repair: async () => { throw new Error('must not repair'); }
  });
  assert.equal(result.ok, false);
  assert.equal(result.outcome, 'cost-ceiling');
  assert.equal(result.repairsUsed, 0);
});

test('repair budget: within budget still converges', async () => {
  let repaired = false;
  const result = await runRepairLoop({
    packageId: 'pkg-core',
    maxRepairs: 1,
    budget: { maxCostUsd: 10 },
    budgetMs: 10_000,
    verify: async () => (repaired ? { ok: true } : failing),
    repair: async () => { repaired = true; return { usage: { totalTokens: 1, costUsd: 1 } }; }
  });
  assert.equal(result.ok, true);
  assert.equal(result.outcome, 'converged');
});
