const requiredFields = {
  api: ['domainId', 'operationId', 'method', 'path', 'primaryWorker', 'status', 'evidenceRefs'],
  authz: ['domainId', 'actionId', 'permissionIds', 'scope', 'status', 'evidenceRefs'],
  state: ['domainId', 'stateMachineId', 'stateField', 'versionField', 'status', 'evidenceRefs'],
};

const identityFields = { api: 'operationId', authz: 'actionId', state: 'stateMachineId' };

export function evaluateR5Foundation({ api, authz, state, blueprintPath = 'docs/00-LUCKREAD-ULTIMATE-FEATURE-BLUEPRINT-v2.0.md' }) {
  const errors = [];
  const docs = { api, authz, state };
  for (const [name, doc] of Object.entries(docs)) {
    if (!doc || typeof doc !== 'object') {
      errors.push(`${name}: registry is missing or invalid`);
      continue;
    }
    if (doc.version !== '1.0') errors.push(`${name}: unsupported version ${doc.version}`);
    if (doc.sourceOfTruth !== blueprintPath) errors.push(`${name}: sourceOfTruth must be canonical Blueprint`);
    if (!['NOT_GREEN', 'GREEN'].includes(doc.status)) errors.push(`${name}: invalid status ${doc.status}`);
    if (!Array.isArray(doc.records)) errors.push(`${name}: records must be an array`);
    const seen = new Set();
    for (const record of doc.records ?? []) {
      if (!record || typeof record !== 'object') {
        errors.push(`${name}: invalid record`);
        continue;
      }
      for (const key of ['featureId', ...requiredFields[name]]) {
        if (record[key] === undefined || record[key] === null) {
          errors.push(`${name}: missing required ${key}`);
        } else if (Array.isArray(record[key]) && key !== 'permissionIds' && record[key].length === 0) {
          errors.push(`${name}: ${record.featureId ?? 'unknown'} missing required ${key}`);
        }
      }
      if (name === 'authz' && !Array.isArray(record.permissionIds)) {
        errors.push(`authz: ${record.featureId ?? 'unknown'} permissionIds must be an array`);
      }
      const identity = record[identityFields[name]];
      if (typeof identity === 'string' && identity.length > 0) {
        if (seen.has(identity)) errors.push(`${name}: duplicate ${identityFields[name]} ${identity}`);
        seen.add(identity);
      }
      if (record.status === 'VERIFIED' && (!Array.isArray(record.evidenceRefs) || record.evidenceRefs.length === 0)) {
        errors.push(`${name}: VERIFIED ${record.featureId} requires evidenceRefs`);
      }
    }
  }

  const featureIds = (doc) => new Set((doc?.records ?? []).map((record) => record?.featureId).filter(Boolean));
  const apiIds = featureIds(api);
  const authzIds = featureIds(authz);
  const stateIds = featureIds(state);
  for (const id of apiIds) if (!authzIds.has(id)) errors.push(`R5 API/Authz orphan: ${id} is missing Action/Permission coverage`);
  for (const id of authzIds) if (!apiIds.has(id)) errors.push(`R5 Authz/API orphan: ${id} is missing API operation coverage`);
  // State-machine mappings are optional: not every feature owns a persisted state machine.
  // When a state mapping exists, it must belong to a feature with both API and authz coverage.
  for (const id of stateIds) {
    if (!apiIds.has(id) || !authzIds.has(id)) errors.push(`R5 state orphan: ${id} must resolve API + Action/Permission coverage`);
  }

  const green = api?.status === 'GREEN' && authz?.status === 'GREEN' && state?.status === 'GREEN';
  return {
    errors,
    green,
    recordCounts: {
      api: api?.records?.length ?? 0,
      authz: authz?.records?.length ?? 0,
      state: state?.records?.length ?? 0,
    },
  };
}
