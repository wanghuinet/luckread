import test from 'node:test';
import assert from 'node:assert/strict';
import { isTestEvidenceRef } from './code-evidence-classification.mjs';

test('recognizes common entity test and spec paths', () => {
  assert.equal(isTestEvidenceRef('workers/W05-social/src/index.test.ts'), true);
  assert.equal(isTestEvidenceRef('workers/W01-payload/tests/int/adapter.int.spec.ts'), true);
  assert.equal(isTestEvidenceRef('workers\\\\W05-social\\\\src\\\\index.test.ts'), true);
});

test('does not classify implementation and unrelated paths as tests', () => {
  assert.equal(isTestEvidenceRef('workers/W05-social/src/index.ts'), false);
  assert.equal(isTestEvidenceRef('workers/W05-social/src/contest.ts'), false);
  assert.equal(isTestEvidenceRef('docs/test-policy.md'), false);
  assert.equal(isTestEvidenceRef(null), false);
});
