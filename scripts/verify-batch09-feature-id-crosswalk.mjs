import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const crosswalkPath = 'contracts/alignment/batch09-feature-id-crosswalk.v1.json'
const batchPath = 'docs/00-LUCKREAD-BLUEPRINT-ENHANCEMENT-BATCH-09-DEVELOPER-MINIAPP-OPENPLATFORM-GAME-v1.0.md'
const inventoryPath = 'contracts/alignment/feature-inventory.v1.json'
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')
const crosswalk = JSON.parse(read(crosswalkPath))
const inventory = JSON.parse(read(inventoryPath))
const source = read(batchPath)
const declared = [...source.matchAll(/^\s*[-*]\s+((?:DEV|MINIAPP|GAME|MARKETPLACE)-\d{3})\s+(.+?)\s*$/gm)]
  .map(([, featureId, name]) => ({ featureId, name: name.replace(/[\`*_]+/g, '').trim() }))
const global = new Map((inventory.features ?? []).map((item) => [item.featureId, item.name]))
const records = crosswalk.records ?? []
const fail = (message) => { console.error(\`BATCH09_CROSSWALK_INVALID: \${message}\`); process.exit(1) }

if (crosswalk.status !== 'CROSSWALK_DEFINED_NOT_IMPLEMENTED') fail('crosswalk must not claim implementation completion')
if (declared.length !== 47 || records.length !== declared.length) fail(\`expected 47 declarations and records; got \${declared.length}/\${records.length}\`)
const bySource = new Map(records.map((item) => [item.sourceFeatureId, item]))
if (bySource.size !== records.length) fail('duplicate sourceFeatureId')
const canonicalIds = records.map((item) => item.canonicalFeatureId)
if (new Set(canonicalIds).size !== canonicalIds.length) fail('duplicate canonicalFeatureId')
for (const declaration of declared) {
  const record = bySource.get(declaration.featureId)
  if (!record) fail(\`missing crosswalk record for \${declaration.featureId}\`)
  if (record.name !== declaration.name) fail(\`name drift for \${declaration.featureId}\`)
  const existingName = global.get(declaration.featureId)
  const exactReuse = existingName !== undefined && existingName.toLowerCase() === declaration.name.toLowerCase()
  if (exactReuse) {
    if (record.canonicalFeatureId !== declaration.featureId || record.resolution !== 'REUSE_EXISTING_CANONICAL') fail(\`exact semantic match must reuse \${declaration.featureId}\`)
  } else {
    if (record.canonicalFeatureId !== \`B09-\${declaration.featureId}\` || record.resolution !== 'NAMESPACE_BATCH09') fail(\`collision/new feature must use B09 namespace for \${declaration.featureId}\`)
    if (global.has(record.canonicalFeatureId)) fail(\`namespaced ID collides with global inventory: \${record.canonicalFeatureId}\`)
  }
  if (!Array.isArray(record.legacyAliases) || !record.legacyAliases.includes(declaration.featureId)) fail(\`legacy alias missing for \${declaration.featureId}\`)
}
for (const record of records) if (!declared.some((item) => item.featureId === record.sourceFeatureId)) fail(\`orphan record \${record.sourceFeatureId}\`)
console.log('BATCH09_CROSSWALK_VALID: 47 source IDs; global identifiers preserved; implementation remains unverified')
