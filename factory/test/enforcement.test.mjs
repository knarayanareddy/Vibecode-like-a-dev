/** Enforcement packet assets are tailored to the packet's stack. */
import assert from 'node:assert/strict';
import test from 'node:test';
test('the TypeScript contract-test starter ships only to packets whose stack can run it', async () => {
  const { enforcementFiles } = await import('../lib/enforcement.mjs');
  const plan = (stack) => ({ profile: { constraints: { stack } }, gates: [{ id: 'G2-CONTRACTS' }], requirements: [] });
  assert.ok(enforcementFiles(plan('typescript')).has('enforcement/contracts/contract.test.ts'));
  assert.ok(enforcementFiles(plan('undecided')).has('enforcement/contracts/contract.test.ts'));
  assert.ok(enforcementFiles(plan({ web: 'typescript', api: 'go' })).has('enforcement/contracts/contract.test.ts'));
  assert.equal(enforcementFiles(plan('python')).has('enforcement/contracts/contract.test.ts'), false);
  assert.equal(enforcementFiles(plan({ api: 'go', worker: 'rust' })).has('enforcement/contracts/contract.test.ts'), false);
});
