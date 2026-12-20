import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const crosswalk = JSON.parse(fs.readFileSync(path.join(root, 'contracts/alignment/batch09-feature-id-crosswalk.v1.json'), 'utf8'))
const batch = fs.readFileSync(path.join(root, 'docs/00-LUCKREAD-BLUEPRINT-ENHANCEMENT-BATCH-09-DEVELOPER-MINIAPP-OPENPLATFORM-GAME-v1.0.md'), 'utf8')
const inventory = JSON.parse(fs.readFileSync(path.join(root, 'contracts/alignment/feature-inventory.v1.json'), 'utf8'))
const legacy = JSON.parse(fs.readFileSync(path.join(root, 'contracts/capability/reconciliation-batches/AC-developer.v1.json'), 'utf8'))
const declared = [...batch.matchAll(/^\s*[-*]\s+((?:DEV|MINIAPP|GAME|MARKETPLACE)-\d{3})\s+(.+?)\s*$/gm)]
  .map(([, featureId, name]) => ({ featureId, name: name.trim() }))
const global = new Map((inventory.features ?? []).map((item) => [item.featureId, item.name]))
const legacyMap = new Map((legacy.records ?? []).map((item) => [item.featureId, item.name]))
const exactTargets = new Map([
  ['DEV-001', ['DEV-001', 'developer account']],
  ['DEV-004', ['DEV-002', 'application registration']],
  ['DEV-006', ['DEV-004', 'OAuth application']],
  ['DEV-007', ['DEV-003', 'API credentials']],
  ['DEV-020', ['DEV-010', 'developer analytics']],
])
const records = crosswalk.records ?? []
const fail = (message) => { console.error('BATCH09_CROSSWALK_INVALID: ' + message); process.exit(1) }

if (crosswalk.status !== 'CROSSWALK_DEFINED_NOT_IMPLEMENTED') fail('crosswalk must not claim implementation completion')
if (declared.length !== 47 || records.length !== declared.length) fail('expected 47 declarations and records; got ' + declared.length + '/' + records.length)
if (legacyMap.size !== 10) fail('expected the 10 legacy AC developer feature records')
for (const [id, name] of legacyMap) if (global.get(id) !== name) fail('legacy AC/global inventory semantic drift at ' + id)
const bySource = new Map(records.map((item) => [item.sourceFeatureId, item]))
if (bySource.size !== records.length) fail('duplicate sourceFeatureId')
const canonicalIds = records.map((item) => item.canonicalFeatureId)
if (new Set(canonicalIds).size !== canonicalIds.length) fail('duplicate canonicalFeatureId')
for (const declaration of declared) {
  const record = bySource.get(declaration.featureId)
  if (!record) fail('missing crosswalk record for ' + declaration.featureId)
  if (record.name !== declaration.name) fail('name drift for ' + declaration.featureId)
  const exactTarget = exactTargets.get(declaration.featureId)
  if (exactTarget) {
    if (record.resolution !== 'REUSE_CANONICAL' || record.relationship !== 'SAME_FEATURE' || record.canonicalFeatureId !== exactTarget[0] || !record.semanticRationale) fail('invalid semantic reuse for ' + declaration.featureId)
    if (global.get(exactTarget[0]) !== exactTarget[1]) fail('canonical semantic target drift for ' + declaration.featureId)
  } else {
    if (record.canonicalFeatureId !== 'B09-' + declaration.featureId) fail('non-canonical Batch09 ID for ' + declaration.featureId)
    if (global.has(record.canonicalFeatureId)) fail('namespaced ID collides with global inventory: ' + record.canonicalFeatureId)
    if (record.resolution === 'CHILD_OF_CANONICAL' && (!record.relatedCanonicalFeatureIds?.length || record.relationship !== 'SPECIALIZATION_OR_EXTENSION')) fail('missing explicit parent for specialization ' + declaration.featureId)
    if (record.resolution === 'NEW_CANONICAL' && (record.relatedCanonicalFeatureIds?.length || record.relationship !== 'NEW_FEATURE')) fail('unexpected parent on new feature ' + declaration.featureId)
    if (!['CHILD_OF_CANONICAL', 'NEW_CANONICAL'].includes(record.resolution)) fail('unknown resolution for ' + declaration.featureId)
    for (const parent of record.relatedCanonicalFeatureIds ?? []) {
      if (!global.has(parent) && !records.some((candidate) => candidate.canonicalFeatureId === parent)) fail('unknown parent ' + parent + ' for ' + declaration.featureId)
    }
  }
}
for (const record of records) if (!declared.some((item) => item.featureId === record.sourceFeatureId)) fail('orphan record ' + record.sourceFeatureId)
if (crosswalk.legacyCanonicalIds?.length !== legacyMap.size || crosswalk.legacyCanonicalIds.some((item) => item.consistency !== 'MATCH')) fail('legacy canonical reconciliation snapshot is inconsistent')
console.log('BATCH09_CROSSWALK_VALID: 47 source IDs; 10 legacy IDs reconciled; semantic reuse and parent links verified; implementation remains unverified')
