import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApiOperationEvidence } from './build-code-evidence-inventory.mjs';

test('API schema contract locator is not promoted to schema evidence without implementation', () => {
  const operation = {
    operationId: 'createAppeal',
    schemaRef: 'contracts/api/report-appeal.v1.json#/operations/1',
    sourceRefs: ['contracts/openapi/v1/openapi.yaml', 'contracts/api/api-inventory.v1.json'],
  };
  const result = buildApiOperationEvidence(operation, new Map(), 'contracts/alignment/cross-system-mapping.v1.json');
  assert.equal(result.implementationStatus, 'UNRESOLVED');
  assert.deepEqual(result.implementationRefs, []);
  assert.deepEqual(result.testRefs, []);
  assert.deepEqual(result.schemaEvidenceRefs, []);
  assert.deepEqual(result.sourceRefs, operation.sourceRefs);
});

test('API schema contract locator remains separate when executable implementation exists', () => {
  const operation = {
    operationId: 'createAppeal',
    schemaRef: 'contracts/api/report-appeal.v1.json#/operations/1',
    sourceRefs: ['contracts/openapi/v1/openapi.yaml', 'contracts/api/api-inventory.v1.json'],
  };
  const refs = new Map([['createAppeal', [
    'workers/W06-governance/src/appeal-runtime.ts',
    'workers/W06-governance/src/appeal-runtime.test.ts',
  ]]]);
  const result = buildApiOperationEvidence(operation, refs, 'contracts/alignment/cross-system-mapping.v1.json');
  assert.equal(result.implementationStatus, 'IMPLEMENTED');
  assert.deepEqual(result.implementationRefs, ['workers/W06-governance/src/appeal-runtime.ts']);
  assert.deepEqual(result.testRefs, ['workers/W06-governance/src/appeal-runtime.test.ts']);
  assert.deepEqual(result.schemaEvidenceRefs, []);
});
