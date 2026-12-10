export function isTestEvidenceRef(ref) {
  if (typeof ref !== 'string') return false;
  const normalized = ref.replaceAll('\\', '/');
  return /\.(test|spec)\./i.test(normalized);
}

export function buildApiOperationEvidence(operation, codeRefsByOperation, mappingPath) {
  const codeRefs = [...new Set(codeRefsByOperation.get(operation.operationId) ?? [])]
    .filter((ref) => typeof ref === 'string' && ref.startsWith('workers/'));
  const testRefs = codeRefs.filter((ref) => /\\.(test|spec)\\./.test(ref));
  const implementationRefs = codeRefs.filter((ref) => !testRefs.includes(ref));
  const implemented = implementationRefs.length > 0;
  return {
    evidenceId: `API_OPERATION:${operation.operationId}`,
    subjectType: 'API_OPERATION',
    subjectId: operation.operationId,
    implementationStatus: implemented ? 'IMPLEMENTED' : 'UNRESOLVED',
    implementationRefs,
    testRefs,
    // API schemaRef is a contract locator, not executable persistence/schema evidence.
    schemaEvidenceRefs: [],
    sourceRefs: implemented
      ? [...new Set([...(operation.sourceRefs ?? ['contracts/alignment/api-inventory.v1.json']), mappingPath])]
      : (operation.sourceRefs ?? ['contracts/alignment/api-inventory.v1.json']),
    blockers: implemented ? [] : ['Runtime API implementation evidence is not yet mechanically discovered'],
  };
}
