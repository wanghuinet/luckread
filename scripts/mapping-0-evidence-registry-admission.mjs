#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { validateEvidenceRegistryV2, validatePersistenceIdentityRegistry } from './evidence-registry-v2-compatibility.mjs'

const root = process.cwd()
const paths = {
  v1: 'contracts/evidence/mapping-0-evidence-registry.v1.json',
  v2: 'contracts/evidence/mapping-0-evidence-registry.v2.json',
  persistence: 'contracts/persistence/persistence-identity-registry.v1.json',
}
const fail = (message) => {
  console.error(`MAPPING_0_EVIDENCE_ADMISSION_BLOCKED: ${message}`)
  process.exit(1)
}
function readJson(relativePath) {
  const absolutePath = path.join(root, relativePath)
  if (!fs.existsSync(absolutePath)) fail(`missing ${relativePath}`)
  try { return JSON.parse(fs.readFileSync(absolutePath, 'utf8')) }
  catch (error) { fail(`invalid JSON ${relativePath}: ${error.message}`) }
}

export function validateEvidenceRegistries({ v1, v2, persistence }) {
  const persistenceResult = validatePersistenceIdentityRegistry(persistence)
  const v2Result = validateEvidenceRegistryV2(v2, persistence)
  const errors = [
    ...persistenceResult.errors.map((error) => `persistence: ${error}`),
    ...v2Result.errors.map((error) => `v2: ${error}`),
  ]
  if (!v1 || v1.version !== '1.0' || !Array.isArray(v1.records)) {
    errors.push('v1: legacy registry must remain version 1.0 with a records array')
  }
  return { valid: errors.length === 0, errors }
}

const v1 = readJson(paths.v1)
const v2 = readJson(paths.v2)
const persistence = readJson(paths.persistence)
const result = validateEvidenceRegistries({ v1, v2, persistence })
if (!result.valid) {
  console.error('MAPPING_0_EVIDENCE_ADMISSION_RED')
  for (const error of result.errors) console.error(`  - ${error}`)
  process.exitCode = 1
} else {
  console.log(`MAPPING_0_EVIDENCE_V2_VALID: v1Records=${v1.records.length}; v2Records=${v2.records.length}; persistenceIdentities=${persistence.records.length}`)
}
if (process.exitCode !== 1) {
  const legacy = spawnSync(process.execPath, ['scripts/mapping-0-evidence-registry-check.mjs'], { stdio: 'inherit' })
  if (legacy.error || legacy.status !== 0) {
    console.error('MAPPING_0_LEGACY_EVIDENCE_ADMISSION_RED')
    process.exit(1)
  }
  console.log('MAPPING_0_EVIDENCE_ADMISSION_GREEN: v1 compatibility and v2 validation passed')
}
