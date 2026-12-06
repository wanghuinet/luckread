import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const validator = fileURLToPath(new URL('./entity-implementation-evidence-check.mjs', import.meta.url));
const tempRoots = [];
const fixture = (record) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'luckread-entity-evidence-'));
  tempRoots.push(root);
  fs.mkdirSync(path.join(root, 'contracts/entity'), { recursive: true });
  fs.copyFileSync(validator, path.join(root, 'entity-implementation-evidence-check.mjs'));
  fs.writeFileSync(path.join(root, 'contracts/entity/entity-catalog.v1.json'), JSON.stringify({
    records: [{ entityId: 'ENT-TEST', status: 'PROPOSED' }]
  }));
  fs.writeFileSync(path.join(root, 'contracts/entity/entity-implementation-evidence.v1.json'), JSON.stringify({
    version: '1.0',
    sourceOfTruth: 'contracts/entity/entity-catalog.v1.json',
    status: 'NOT_GREEN',
    records: [record]
  }));
  return root;
};
const run = (root) => spawnSync(process.execPath, ['entity-implementation-evidence-check.mjs'], {
  cwd: root, encoding: 'utf8'
});

afterEach(() => {
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const base = {
  entityId: 'ENT-TEST',
  catalogStatus: 'PROPOSED',
  implementationStatus: 'IMPLEMENTED',
  implementationRefs: ['src/example.ts'],
  schemaEvidenceRefs: [],
  migrationEvidenceRefs: [],
  payloadNativeEvidenceRefs: [],
  extensionEvidenceRefs: [],
  blockers: ['Promotion remains blocked pending independent runtime proof.'],
  status: 'BLOCKED'
};

test('accepts implementation refs that resolve inside the repository', () => {
  const root = fixture(base);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/example.ts'), 'export {};');
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
});

test('blocks missing implementation artifacts', () => {
  const root = fixture(base);
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing repository reference/);
});

test('blocks path traversal references', () => {
  const root = fixture({ ...base, implementationRefs: ['../../outside.ts'] });
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /path escapes repository/);
});

test('does not require artifact resolution for CONTRACT_ONLY records', () => {
  const root = fixture({
    ...base,
    implementationStatus: 'CONTRACT_ONLY',
    implementationRefs: [],
    status: 'BLOCKED'
  });
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
});
