#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHECKS,
  REQUIRED_CONTRACTS,
  VALIDATORS,
  classifyGateStatus,
  summarizeOverallStatus,
} from './unified-cl-preflight.mjs';

test('the preflight inventory declares exactly the 32 ordered contract-75 checks', () => {
  assert.equal(CHECKS.length, 32);
  assert.deepEqual(CHECKS.map((item) => item.sequence), Array.from({ length: 32 }, (_, index) => index + 1));
  assert.equal(CHECKS[31].id, 'final-cl-decision');
});

test('the required cross-cutting contract set is explicit and unique', () => {
  assert.equal(REQUIRED_CONTRACTS.length, 22);
  assert.equal(new Set(REQUIRED_CONTRACTS).size, REQUIRED_CONTRACTS.length);
  assert.ok(REQUIRED_CONTRACTS.some((item) => item.startsWith('docs/176-EVIDENCE-REGISTRY-')));
  assert.ok(REQUIRED_CONTRACTS.some((item) => item.startsWith('docs/181-')));
});

test('a complete file-presence check can pass only with observed PASS evidence', () => {
  const gate = CHECKS.find((item) => item.id === 'cross-cutting-contract-presence');
  assert.equal(classifyGateStatus(gate, {}, 'PASS'), 'PASS');
  assert.equal(classifyGateStatus(gate, {}, 'FAIL'), 'FAIL');
  assert.equal(classifyGateStatus(gate, {}, null), 'BLOCKED');
});

test('a partial validator cannot promote a gate to PASS', () => {
  const gate = CHECKS.find((item) => item.id === 'l1-l4-traceability');
  const results = Object.fromEntries(gate.validatorIds.map((id) => [id, { status: 'PASS' }]));
  assert.equal(classifyGateStatus(gate, results), 'BLOCKED');
});

test('a failing validator makes its gate FAIL', () => {
  const gate = CHECKS.find((item) => item.id === 'api-contract-consistency');
  assert.equal(classifyGateStatus(gate, { 'api-contract-ci': { status: 'FAIL' } }), 'FAIL');
});

test('missing or unregistered validators remain BLOCKED', () => {
  const gate = CHECKS.find((item) => item.id === 'l5-execution-specification');
  assert.equal(classifyGateStatus(gate, {}), 'BLOCKED');
  assert.ok(VALIDATORS.every((validator) => validator.file.startsWith('scripts/')));
});

test('overall status is fail-closed: FAIL outranks BLOCKED, and BLOCKED outranks PASS', () => {
  assert.equal(summarizeOverallStatus([{ status: 'PASS' }, { status: 'BLOCKED' }]), 'BLOCKED');
  assert.equal(summarizeOverallStatus([{ status: 'BLOCKED' }, { status: 'FAIL' }]), 'FAIL');
  assert.equal(summarizeOverallStatus([{ status: 'PASS' }, { status: 'NOT-APPLICABLE' }]), 'PASS');
});

test('empty and unknown status sets fail closed', () => {
  assert.equal(summarizeOverallStatus([]), 'BLOCKED');
  assert.equal(summarizeOverallStatus([{ status: 'UNKNOWN' }]), 'FAIL');
});
