#!/usr/bin/env node
/**
 * Read-only shadow report for Mapping 0 typed evidence subject resolution.
 * This is diagnostic only: it never changes registry records or admission.
 */
import fs from 'node:fs'
import path from 'node:path'
import { buildEvidenceSubjectResolver } from './evidence-subject-resolver.mjs'

const root = process.cwd()
const readJson = (relativePath) => {
  const file = path.join(root, relativePath)
  if (!fs.existsSync(file)) throw new Error(`Missing canonical registry: ${relativePath}`)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function summarizeShadowResolution(records, resolver) {
  const counts = Object.create(null)
  const unresolved = []
  for (const record of records) {
    // Context is explicit provenance on the evidence record; never infer a
    // parent from a matching ID or from whichever registry happens to match.
    const resolution = resolver.resolve(
      record.subjectType,
      record.subjectId,
      record.subjectContext ?? {}
    )
    counts[resolution.status] = (counts[resolution.status] ?? 0) + 1
    if (resolution.status !== 'RESOLVED') {
      unresolved.push({
        evidenceId: record.evidenceId,
        subjectType: record.subjectType,
        subjectId: record.subjectId,
        status: resolution.status,
        requiredContext: resolution.requiredContext,
      })
    }
  }
  return { total: records.length, counts, unresolved, blocking: false }
}

function main() {
  const evidence = readJson('contracts/evidence/mapping-0-evidence-registry.v1.json')
  const registries = {
    featureInventory: readJson('contracts/alignment/feature-inventory.v1.json'),
    entityCatalog: readJson('contracts/entity/entity-catalog.v1.json'),
    entityFieldContract: readJson('contracts/entity/entity-field-contract.v1.json'),
    apiOperationRegistry: readJson('contracts/api/feature-api-operation-registry.v1.json'),
    dtoRegistry: readJson('contracts/dto/auth-dto-records.v1.json'),
    migrationManifests: [
      'contracts/migration/AUTH-002-006-migration-manifest.v1.json',
    ].filter((relativePath) => fs.existsSync(path.join(root, relativePath)))
      .map(readJson),
  }
  const resolver = buildEvidenceSubjectResolver(registries)
  const report = summarizeShadowResolution(evidence.records ?? [], resolver)
  const output = {
    mode: 'READ_ONLY_SHADOW',
    admissionChanged: false,
    registryChanged: false,
    registryVersion: evidence.version,
    evidenceSubjectCount: report.total,
    statusCounts: report.counts,
    unresolved: report.unresolved,
    blocking: false,
    note: 'Only existing Evidence Registry subjects are counted. Adapter coverage probes are not evidence and do not affect admission.',
  }
  console.log(JSON.stringify(output, null, 2))
  // Shadow resolution is diagnostic only. Existing historical references may
  // intentionally remain unresolved; admission stays governed by canonical gates.
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) main()
