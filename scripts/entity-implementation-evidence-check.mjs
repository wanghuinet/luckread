import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const catalog = readJson('contracts/entity/entity-catalog.v1.json');
const evidence = readJson('contracts/entity/entity-implementation-evidence.v1.json');
const errors = [];
const refFields = [
  'implementationRefs',
  'schemaEvidenceRefs',
  'migrationEvidenceRefs',
  'payloadNativeEvidenceRefs',
  'extensionEvidenceRefs'
];

if (evidence.version !== '1.0') errors.push(`unsupported evidence version: ${evidence.version}`);
if (evidence.sourceOfTruth !== 'contracts/entity/entity-catalog.v1.json') errors.push('evidence sourceOfTruth mismatch');
if (!Array.isArray(catalog.records) || !Array.isArray(evidence.records)) {
  console.error('ENTITY_IMPLEMENTATION_EVIDENCE_GATE=BLOCKED');
  console.error('- catalog.records and evidence.records must be arrays');
  process.exit(1);
}

const catalogIds = catalog.records.map((r) => r.entityId);
const evidenceIds = evidence.records.map((r) => r.entityId);
const duplicates = (xs) => xs.filter((x, i) => xs.indexOf(x) !== i);
for (const id of duplicates(catalogIds)) errors.push(`duplicate catalog entity: ${id}`);
for (const id of duplicates(evidenceIds)) errors.push(`duplicate evidence entity: ${id}`);
for (const id of evidenceIds) if (!catalogIds.includes(id)) errors.push(`unknown evidence entity: ${id}`);
for (const entity of catalog.records) {
  if (entity.status !== 'PROPOSED' && !evidenceIds.includes(entity.entityId)) {
    errors.push(`missing implementation evidence: ${entity.entityId}`);
  }
}

function validateRef(entityId, field, ref) {
  if (typeof ref !== 'string' || ref.trim() === '') {
    errors.push(`${entityId}: ${field} contains an empty/non-string reference`);
    return;
  }
  // External evidence is a locator, not a locally verifiable artifact.
  if (/^https:\/\//i.test(ref)) return;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(ref) || ref.startsWith('/')) {
    errors.push(`${entityId}: ${field} contains an unsupported reference: ${ref}`);
    return;
  }
  const normalized = path.posix.normalize(ref.replaceAll('\\\\', '/'));
  if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) {
    errors.push(`${entityId}: ${field} path escapes repository: ${ref}`);
    return;
  }
  const absolute = path.resolve(root, normalized);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    errors.push(`${entityId}: ${field} path escapes repository: ${ref}`);
    return;
  }
  if (!fs.existsSync(absolute)) {
    errors.push(`${entityId}: missing repository reference in ${field}: ${ref}`);
  }
}

const byId = new Map(evidence.records.map((r) => [r.entityId, r]));
for (const entity of catalog.records) {
  const r = byId.get(entity.entityId);
  if (!r) continue;
  if (r.catalogStatus !== entity.status) errors.push(`${entity.entityId}: catalogStatus mismatch (${r.catalogStatus} vs ${entity.status})`);
  if (entity.status === 'VERIFIED' && r.implementationStatus !== 'IMPLEMENTED') {
    errors.push(`${entity.entityId}: VERIFIED catalog entity must be IMPLEMENTED`);
  }
  if (r.implementationStatus === 'IMPLEMENTED' && (!Array.isArray(r.implementationRefs) || r.implementationRefs.length === 0)) {
    errors.push(`${entity.entityId}: IMPLEMENTED requires implementationRefs`);
  }
  if (r.status === 'VERIFIED' && r.implementationStatus !== 'IMPLEMENTED') {
    errors.push(`${entity.entityId}: VERIFIED evidence status requires IMPLEMENTED`);
  }
  if (r.status === 'VERIFIED' && (!Array.isArray(r.blockers) || r.blockers.length > 0)) {
    errors.push(`${entity.entityId}: VERIFIED evidence cannot retain blockers`);
  }

  for (const field of refFields) {
    const refs = r[field];
    if (refs === undefined) continue;
    if (!Array.isArray(refs)) {
      errors.push(`${entity.entityId}: ${field} must be an array`);
      continue;
    }
    // Only implementation-claiming records are held to artifact-resolution
    // requirements. PROPOSED/CONTRACT_ONLY records may intentionally be partial.
    if (r.implementationStatus === 'IMPLEMENTED' || r.status === 'VERIFIED') {
      for (const ref of refs) validateRef(entity.entityId, field, ref);
    }
  }
}

if (errors.length) {
  console.error('ENTITY_IMPLEMENTATION_EVIDENCE_GATE=BLOCKED');
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(`ENTITY_IMPLEMENTATION_EVIDENCE_GATE=${evidence.status === 'GREEN' ? 'PASS' : 'NOT_GREEN'}`);
