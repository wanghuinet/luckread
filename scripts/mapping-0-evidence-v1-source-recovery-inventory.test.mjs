import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  buildEvidenceSourceRecoveryInventory,
  renderEvidenceSourceRecoveryInventoryMarkdown,
} from './mapping-0-evidence-v1-source-recovery-inventory.mjs'

const record = (evidenceId, sourceRef, overrides = {}) => ({
  evidenceId, type: 'INTEGRATION_TEST', sourceRef,
  commitSha: 'a'.repeat(40), timestamp: '2026-12-06T00:00:00Z',
  ...overrides,
})
const registry = (records) => ({ version: '1.0', records })

test('classifies present, missing, external, and unsafe source locators without reading source content', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'evidence-source-inventory-'))
  try {
    await mkdir(path.join(root, 'artifacts'))
    await writeFile(path.join(root, 'artifacts', 'proof.txt'), 'private source content')
    const inventory = await buildEvidenceSourceRecoveryInventory(registry([
      record('EVD-PRESENT', 'artifacts/proof.txt'),
      record('EVD-MISSING', 'artifacts/missing.txt'),
      record('EVD-EXTERNAL', 'https://example.invalid/proof'),
      record('EVD-TRAVERSAL', '../outside.txt'),
      record('EVD-ABSOLUTE', path.join(root, 'artifacts', 'proof.txt')),
    ]), root)

    assert.deepEqual(inventory.records.map((item) => item.locatorStatus), [
      'PRESENT', 'MISSING', 'EXTERNAL', 'UNSAFE_PATH', 'UNSAFE_PATH',
    ])
    assert.equal(inventory.records[0].entryType, 'FILE')
    assert.equal(inventory.records[0].resolvedPath, 'artifacts/proof.txt')
    assert.equal(inventory.countsByLocatorStatus.PRESENT, 1)
    assert.equal(inventory.countsByLocatorStatus.MISSING, 1)
    assert.equal(inventory.safeguards.sourceContentsInspected, false)
    assert.equal(inventory.safeguards.writesPerformed, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('rejects malformed registries and duplicate evidence IDs', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'evidence-source-inventory-'))
  try {
    await assert.rejects(() => buildEvidenceSourceRecoveryInventory({ version: '2.0', records: [] }, root))
    await assert.rejects(() => buildEvidenceSourceRecoveryInventory(
      registry([record('EVD-DUP', 'a'), record('EVD-DUP', 'b')]), root,
    ), /duplicate evidenceId/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('renders a complete and explicitly non-admissive Markdown report', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'evidence-source-inventory-'))
  try {
    await writeFile(path.join(root, 'proof.md'), 'content')
    const inventory = await buildEvidenceSourceRecoveryInventory(registry([
      record('EVD-REPORT-1', 'proof.md'),
      record('EVD-REPORT-2', 'missing.md'),
    ]), root)
    const report = renderEvidenceSourceRecoveryInventoryMarkdown(inventory)
    assert.match(report, /EVD-REPORT-1/)
    assert.match(report, /EVD-REPORT-2/)
    assert.match(report, /PRESENT/)
    assert.match(report, /MISSING/)
    assert.match(report, /Presence is not proof/)
    assert.match(report, /No source contents are read/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
