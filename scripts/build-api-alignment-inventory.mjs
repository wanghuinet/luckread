import fs from 'node:fs';

const root = process.cwd();
const openapiPath = 'contracts/openapi/v1/openapi.yaml';
const apiInventoryPath = 'contracts/api/api-inventory.v1.json';
const featureInventoryPath = 'contracts/alignment/feature-inventory.v1.json';
const outPath = 'contracts/alignment/api-inventory.v1.json';

const fail = (message) => {
  console.error(`API alignment inventory blocked: ${message}`);
  process.exit(1);
};

if (!fs.existsSync(openapiPath)) fail(`missing ${openapiPath}`);
if (!fs.existsSync(apiInventoryPath)) fail(`missing ${apiInventoryPath}`);
if (!fs.existsSync(featureInventoryPath)) fail(`missing ${featureInventoryPath}; build the canonical feature inventory first`);

const openapiRaw = fs.readFileSync(openapiPath, 'utf8');
const inventory = JSON.parse(fs.readFileSync(apiInventoryPath, 'utf8'));
const featureInventory = JSON.parse(fs.readFileSync(featureInventoryPath, 'utf8'));
const knownFeatureIds = new Set((featureInventory.features ?? []).map((feature) => feature.featureId));
const operationFeatureMap = inventory.operation_feature_map ?? {};
const operationOverrides = inventory.operation_overrides ?? {};

// Lightweight OpenAPI path/operation extraction with no `yaml` runtime
// dependency. Mirrors scripts/sync-rc-openapi.mjs, which already removed the
// undeclared `yaml` import for the same contract-first document.
const serverUrlMatch = openapiRaw.match(/^servers:\s*\n\s*-\s*url:\s*([^\s#]+)/m);
const serverUrl = String(serverUrlMatch?.[1] ?? '').replace(/\/$/, '');

const operations = [];
{
  const lines = openapiRaw.split(/\r?\n/);
  let currentPath = null;
  let currentMethod = null;
  let currentOperationId = null;
  const flush = () => {
    if (currentPath && currentMethod && currentOperationId) {
      operations.push({ operationId: currentOperationId, method: currentMethod, rawPath: currentPath });
    }
    currentOperationId = null;
  };
  for (const line of lines) {
    const pathMatch = line.match(/^  (\/[^:#]+):\s*$/);
    if (pathMatch) { flush(); currentPath = pathMatch[1].trim(); currentMethod = null; continue; }
    const methodMatch = line.match(/^    (get|post|put|patch|delete|head|options|trace):\s*$/i);
    if (methodMatch && currentPath) { flush(); currentMethod = methodMatch[1].toUpperCase(); continue; }
    if (!currentPath || !currentMethod) continue;
    const operationMatch = line.match(/^(\s+)operationId:\s*([^#\s]+)/);
    if (operationMatch) currentOperationId = operationMatch[2].trim();
  }
  flush();
}

const openapiOperationIds = new Set(operations.map((operation) => operation.operationId));
for (const [operationId, mapping] of Object.entries(operationFeatureMap)) {
  if (!openapiOperationIds.has(operationId)) fail(`operation_feature_map references unknown OpenAPI operationId '${operationId}'`);
  if (!mapping || !Array.isArray(mapping.feature_ids) || mapping.feature_ids.length === 0) {
    fail(`operation_feature_map '${operationId}' must declare a non-empty feature_ids array`);
  }
  if (new Set(mapping.feature_ids).size !== mapping.feature_ids.length) {
    fail(`operation_feature_map '${operationId}' contains duplicate feature IDs`);
  }
  for (const featureId of mapping.feature_ids) {
    if (!knownFeatureIds.has(featureId)) fail(`operation_feature_map '${operationId}' references unknown canonical feature '${featureId}'`);
  }
  const schemaRef = mapping.schema_ref ?? '';
  if (typeof schemaRef !== 'string') fail(`operation_feature_map '${operationId}' schema_ref must be a string`);
  if (schemaRef) {
    const schemaPath = schemaRef.split('#', 1)[0];
    if (!fs.existsSync(schemaPath)) fail(`operation_feature_map '${operationId}' references missing schema contract '${schemaPath}'`);
  }
}

for (const [operationId, override] of Object.entries(operationOverrides)) {
  if (!openapiOperationIds.has(operationId)) fail(`operation_overrides references unknown OpenAPI operationId '${operationId}'`);
  if (!override || typeof override !== 'object') fail(`operation_overrides '${operationId}' must be an object`);
  if (override.status !== undefined && !(inventory.endpoint_status ?? []).includes(override.status)) {
    fail(`operation_overrides '${operationId}' uses unknown endpoint status '${override.status}'`);
  }
  if (override.schema_ref !== undefined && typeof override.schema_ref !== 'string') {
    fail(`operation_overrides '${operationId}' schema_ref must be a string`);
  }
  if (override.schema_ref) {
    const schemaPath = override.schema_ref.split('#', 1)[0];
    if (!fs.existsSync(schemaPath)) fail(`operation_overrides '${operationId}' references missing schema contract '${schemaPath}'`);
  }
  if (override.source_refs !== undefined && !Array.isArray(override.source_refs)) {
    fail(`operation_overrides '${operationId}' source_refs must be an array`);
  }
  for (const sourceRef of override.source_refs ?? []) {
    if (typeof sourceRef !== 'string' || !sourceRef.trim() || !fs.existsSync(sourceRef)) {
      fail(`operation_overrides '${operationId}' references missing source '${String(sourceRef)}'`);
    }
  }
  const mapping = operationFeatureMap[operationId];
  if (mapping?.schema_ref && override.schema_ref && mapping.schema_ref !== override.schema_ref) {
    fail(`operation_feature_map and operation_overrides declare conflicting schema_ref values for '${operationId}'`);
  }
}

const versionPrefix = '/v1';
const canonicalizePath = (rawPath) => {
  const path = String(rawPath);
  if (path.startsWith(versionPrefix + '/')) return path;
  if (serverUrl.endsWith(versionPrefix) && path.startsWith('/')) return `${versionPrefix}${path}`;
  return path;
};

const groups = inventory.domains ?? {};
const declared = new Map();
for (const [domain, group] of Object.entries(groups)) {
  for (const raw of group.endpoint_groups ?? []) {
    const match = String(raw).match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/v1\/\S+)$/);
    if (!match) fail(`invalid API inventory endpoint '${raw}'`);
    const [, method, path] = match;
    const key = `${method} ${path}`;
    if (declared.has(key)) fail(`duplicate API inventory endpoint '${key}'`);
    declared.set(key, { method, path, domain });
  }
}

const records = [];
const seenCanonical = new Set();
const missingFromInventory = [];
for (const op of operations) {
  const canonicalPath = canonicalizePath(op.rawPath);
  if (!canonicalPath.startsWith('/v1/')) continue;
  const upper = op.method.toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(upper)) continue;
  const key = `${upper} ${canonicalPath}`;
  if (seenCanonical.has(key)) fail(`duplicate canonical OpenAPI endpoint '${key}'`);
  seenCanonical.add(key);
  const declaration = declared.get(key);
  if (!declaration) {
    missingFromInventory.push(key);
    continue;
  }
  const featureMapping = operationFeatureMap[op.operationId] ?? {};
  const operationOverride = operationOverrides[op.operationId] ?? {};
  records.push({
    operationId: op.operationId,
    method: upper,
    path: canonicalPath,
    openapiPath: op.rawPath,
    domain: declaration.domain,
    status: operationOverride.status ?? 'DISCOVERED',
    featureIds: featureMapping.feature_ids ?? [],
    schemaRef: featureMapping.schema_ref ?? operationOverride.schema_ref ?? '',
    openapiRef: `${openapiPath}#${op.method.toLowerCase()}:${op.rawPath}`,
    sourceRefs: [...new Set([
      openapiPath,
      apiInventoryPath,
      ...(featureMapping.feature_ids ? [featureInventoryPath] : []),
      ...(operationOverride.source_refs ?? []),
    ])],
  });
}

const missingFromOpenAPI = [];
for (const [key] of declared) {
  const separator = key.indexOf(' ');
  const method = key.slice(0, separator);
  const canonicalPath = key.slice(separator + 1);
  const matchingRecord = records.find((record) => record.method === method && record.path === canonicalPath);
  if (!matchingRecord) missingFromOpenAPI.push(key);
}

if (missingFromInventory.length || missingFromOpenAPI.length) {
  console.error(`API alignment inventory blocked: missingFromInventory=${missingFromInventory.length}; missingFromOpenAPI=${missingFromOpenAPI.length}`);
  for (const key of missingFromInventory) console.error(`  OPENAPI_NOT_DECLARED: ${key}`);
  for (const key of missingFromOpenAPI) console.error(`  INVENTORY_NOT_IN_OPENAPI: ${key}`);
  process.exit(1);
}

// Keep the canonical path-first ordering, then method ordering for operations
// sharing a path. This matches the committed alignment inventory deterministically.
// Keep path-first, then method ordering with locale-independent comparison.
// Normalize OpenAPI template braces only for sorting; preserve original paths.
const stableSortKey = (value) => value.replaceAll('{', '!').replaceAll('}', '~');
records.sort((a, b) => {
  const left = stableSortKey(`${a.path} ${a.method}`);
  const right = stableSortKey(`${b.path} ${b.method}`);
  return left < right ? -1 : left > right ? 1 : 0;
});
const output = {
  version: '1.0.0',
  status: 'DISCOVERED',
  sourceOfTruth: 'contracts/openapi/v1/openapi.yaml + contracts/api/api-inventory.v1.json + contracts/alignment/feature-inventory.v1.json',
  generatedBy: 'scripts/build-api-alignment-inventory.mjs',
  serverPrefix: serverUrl || null,
  records,
};
fs.writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(`API alignment inventory: ${records.length} canonical operations discovered`);