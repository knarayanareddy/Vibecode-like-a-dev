import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanRiskHints } from '../lib/risk-hints.mjs';

const flags = (idea) => scanRiskHints({ idea, risks: {} });

test('everyday health wording is surfaced for confirmation', () => {
  for (const idea of ["Parents log their kids' allergies so our after-school club cooks safely", 'An app that tracks my insulin doses']) {
    const found = JSON.stringify(flags(idea));
    assert.match(found, /"pii"/, idea);
    assert.match(found, /"regulated"/, idea);
  }
});
