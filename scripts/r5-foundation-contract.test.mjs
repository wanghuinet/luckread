import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateR5Foundation } from './r5-foundation-contract.mjs';

const base = (records, status = 'NOT_GREEN') => ({
  version: '1.0',
  status,
  sourceOfTruth: 'docs/00-LUCKREAD-ULTIMATE-FEATURE-BLUEPRINT-v2.0.md',
  records,
});

const apiRecord = (featureId, operationId) => ({
  featureId, domainId: 'D1-04', operationId, method: 'GET', path: '/v1/example',
  primaryWorker: 'W01', status: 'MAPPED', evidenceRefs: ['contracts/openapi/v1/openapi.yaml'],
});
const authzRecord = (featureId, actionId, permissionIds = ['example.read']) => ({
  featureId, domainId: 'D1-04', actionId, permissionIds, scope: 'owner',
  status: 'MAPPED', evidenceRefs: ['contracts/authz/permissions.json'],
});
const stateRecord = (featureId) => ({
  featureId, domainId: 'D1-04', stateMachineId: 'ExampleStateMachine',
  stateField: 'example_state', versionField: 'example_state_version',
  status: 'MAPPED', evidenceRefs: ['contracts/state-machines/example.json'],
});

test('allows multiple operations and actions for one feature and optional state mapping', () => {
  const result = evaluateR5Foundation({
    api: base([apiRecord('PAY-006', 'getOwnWallet'), apiRecord('PAY-006', 'listOwnWallets')]),
    authz: base([authzRecord('PAY-006', 'getOwnWallet'), authzRecord('PAY-006', 'listOwnWallets')]),
    state: base([]),
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.green, false);
});

test('allows public actions with an explicitly empty permission list', () => {
  const result = evaluateR5Foundation({
    api: base([apiRecord('MON-010', 'getActiveOffer')]),
    authz: base([authzRecord('MON-010', 'getActiveOffer', [])]),
    state: base([]),
  });
  assert.deepEqual(result.errors, []);
});

test('rejects API/Authz feature coverage mismatches', () => {
  const result = evaluateR5Foundation({
    api: base([apiRecord('PAY-006', 'getOwnWallet')]),
    authz: base([authzRecord('PAY-007', 'getOwnRevenue')]),
    state: base([]),
  });
  assert.ok(result.errors.some((error) => error.includes('R5 API/Authz orphan: PAY-006')));
  assert.ok(result.errors.some((error) => error.includes('R5 Authz/API orphan: PAY-007')));
});

test('rejects duplicate operation identities without rejecting repeated feature IDs', () => {
  const result = evaluateR5Foundation({
    api: base([apiRecord('PAY-006', 'getOwnWallet'), apiRecord('PAY-007', 'getOwnWallet')]),
    authz: base([authzRecord('PAY-006', 'getOwnWallet'), authzRecord('PAY-007', 'getOwnRevenue')]),
    state: base([]),
  });
  assert.ok(result.errors.some((error) => error.includes('api: duplicate operationId getOwnWallet')));
});

test('requires any declared state mapping to have API and Authz coverage', () => {
  const result = evaluateR5Foundation({
    api: base([]),
    authz: base([]),
    state: base([stateRecord('AUTH-013')]),
  });
  assert.ok(result.errors.some((error) => error.includes('R5 state orphan: AUTH-013')));
});

test('passes structure only when all three registry statuses are GREEN', () => {
  const result = evaluateR5Foundation({
    api: base([apiRecord('AUTH-013', 'transitionAccountState')], 'GREEN'),
    authz: base([authzRecord('AUTH-013', 'transitionAccountState')], 'GREEN'),
    state: base([stateRecord('AUTH-013')], 'GREEN'),
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.green, true);
});
