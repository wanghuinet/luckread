#!/usr/bin/env node
/**
 * Read-only inventory for the 32 checks in docs/75-UNIFIED-CL-PREFLIGHT-AND-MACHINE-ADMISSION-CONTRACT-v1.0.md.
 *
 * This is deliberately NOT Unified CL and cannot grant implementation admission.
 * It runs only the allow-listed local/static validators below. No deploy, remote
 * DDL, database mutation, provider call, production payment, or file generation
 * is permitted. Partial validators can fail or provide observations, but cannot
 * make a gate PASS unless the gate is explicitly declared COMPLETE.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TextDecoder } from 'node:util';

export const REQUIRED_CONTRACTS = [
  'docs/160-DATA-LIFECYCLE-RETENTION-ERASURE-CONTRACT-v1.0.md',
  'docs/161-BACKUP-DISASTER-RECOVERY-BUSINESS-CONTINUITY-CONTRACT-v1.0.md',
  'docs/162-SCHEMA-MIGRATION-COMPATIBILITY-BACKFILL-CONTRACT-v1.0.md',
  'docs/163-EVENT-SEMANTICS-DELIVERY-ORDERING-REPLAY-DLQ-CONTRACT-v1.0.md',
  'docs/164-CROSS-DOMAIN-CONSISTENCY-SAGA-COMPENSATION-CONTRACT-v1.0.md',
  'docs/165-UNIFIED-ASYNC-OPERATION-CONTRACT-v1.0.md',
  'docs/166-UNIFIED-ERROR-AND-STATE-TAXONOMY-CONTRACT-v1.0.md',
  'docs/167-CACHE-INVALIDATION-HOT-KEY-STAMPEDE-CONTRACT-v1.0.md',
  'docs/168-GLOBAL-SCOPE-TENANT-ORGANIZATION-ISOLATION-CONTRACT-v1.0.md',
  'docs/169-SECURITY-SECRET-KEY-LIFECYCLE-INCIDENT-CONTRACT-v1.0.md',
  'docs/170-RATE-LIMIT-QUOTA-TRAFFIC-SHAPING-CONTRACT-v1.0.md',
  'docs/171-OBSERVABILITY-SLI-SLO-ERROR-BUDGET-CONTRACT-v1.0.md',
  'docs/172-LOCALIZATION-REGION-TIME-CURRENCY-CONTRACT-v1.0.md',
  'docs/173-ACCESSIBILITY-BASELINE-AND-ACCEPTANCE-CONTRACT-v1.0.md',
  'docs/174-CANONICAL-ID-ENTITY-REFERENCE-UNIQUENESS-CONTRACT-v1.0.md',
  'docs/175-FEATURE-FLAG-CONFIG-POLICY-VERSIONING-CONTRACT-v1.0.md',
  'docs/176-EVIDENCE-REGISTRY-ACCEPTANCE-TRACEABILITY-CONTRACT-v1.0.md',
  'docs/177-FINAL-DOCUMENT-CLOSURE-AND-UNIFIED-CL-READINESS-v1.0.md',
  'docs/178-L3-L4-TRACEABILITY-CLOSURE-MATRIX-v1.0.md',
  'docs/179-L5-EXECUTION-SPECIFICATION-CONTRACT-v1.0.md',
  'docs/180-L6-VERIFICATION-AND-EVIDENCE-ATOMIC-UNIT-CONTRACT-v1.0.md',
  'docs/181-L3-L6-HIERARCHY-RECONCILIATION-ADDENDUM-v1.0.md',
];

export const VALIDATORS = [
  { id: 'repository-hygiene', file: 'scripts/repository-hygiene-check.mjs', args: [] },
  { id: 'contract-ci', file: 'scripts/contract-ci.mjs', args: [] },
  { id: 'api-contract-ci', file: 'scripts/api-contract-ci.mjs', args: [] },
  { id: 'capability-graph', file: 'scripts/capability-contract-graph-check.mjs', args: [] },
  { id: 'capability-l1-l4', file: 'scripts/capability-l1-l4-reconciliation.mjs', args: [] },
  { id: 'mapping-evidence-registry', file: 'scripts/mapping-0-evidence-registry-admission.mjs', args: [] },
  { id: 'entity-catalog', file: 'scripts/entity-catalog-check.mjs', args: [] },
  { id: 'entity-fields', file: 'scripts/entity-field-contract-check.mjs', args: [] },
  { id: 'entity-field-schema', file: 'scripts/entity-field-schema-contract-check.mjs', args: [] },
  { id: 'entity-implementation-evidence', file: 'scripts/entity-implementation-evidence-check.mjs', args: [] },
  { id: 'logical-data-authority', file: 'scripts/verify-logical-data-authority.mjs', args: [] },
  { id: 'security-hardening', file: 'scripts/security-hardening-check.mjs', args: [] },
  { id: 'upstream-immutability', file: 'scripts/upstream-product-immutability-check.mjs', args: [] },
  { id: 'three-client-boundary', file: 'scripts/verify-three-client-development-contract.mjs', args: [] },
  { id: 'worker-database-boundary', file: 'scripts/verify-worker-d1-access-boundary.mjs', args: [] },
  { id: 'worker-terminal-routing', file: 'scripts/verify-worker-terminal-routing.mjs', args: [] },
];

const partial = (sequence, id, name, validatorIds, blockers) => ({
  sequence, id, name, coverage: 'PARTIAL', validatorIds, blockers,
});
const missing = (sequence, id, name, blockers) => ({
  sequence, id, name, coverage: 'NONE', validatorIds: [], blockers,
});

export const CHECKS = [
  partial(1, 'repository-document-baseline', 'Repository / Contract Baseline', ['repository-hygiene'], [
    'Repository hygiene is only one part of the baseline.',
    'A run on GitHub refs/heads/main with a matching GITHUB_SHA and a clean worktree is required to attest the current main baseline.',
    'Duplicate contract paths, retired-document references, and all active-contract metadata still need a complete verifier.',
  ]),
  {
    sequence: 2,
    id: 'cross-cutting-contract-presence',
    name: 'Cross-Cutting Contract Presence (160–181)',
    coverage: 'COMPLETE',
    validatorIds: [],
    blockers: [],
    check: 'required-contract-file-presence-and-utf8',
  },
  partial(3, 'contract-index-validation', 'Contract Index Validation', ['contract-ci', 'api-contract-ci'], [
    'Existing validators cover JSON/API contract structures, not every active contract index, dependency, and semantic reference required by contract 75.',
  ]),
  partial(4, 'l1-l4-traceability', 'L1–L4 Traceability', ['capability-graph', 'capability-l1-l4'], [
    'Current checks do not prove every L2→L3→L4 parent edge and all cross-domain traceability requirements.',
  ]),
  missing(5, 'l5-execution-specification', 'L5 Execution Specification Mapping', [
    'No complete main-branch validator proves every required L5 input/output, authorization, state, transaction, idempotency, recovery, audit, cost, and evidence field.',
    'Capability-graph closure candidates in unmerged PRs are not counted as main evidence.',
  ]),
  partial(6, 'l6-verification-mapping', 'L6 Verification Mapping', ['entity-implementation-evidence'], [
    'Entity implementation evidence is not a complete validator for all required L6 atomic claims.',
  ]),
  partial(7, 'evidence-registry-linkage', 'Evidence Registry Linkage', ['mapping-evidence-registry'], [
    'The current registry checker does not prove every required L6 has current, claim-specific executable evidence across the entire platform.',
  ]),
  partial(8, 'canonical-identity', 'Canonical ID / Entity Reference', ['entity-catalog', 'entity-fields', 'entity-field-schema'], [
    'Entity catalog and field checks do not establish uniqueness and reference integrity for every cross-domain identity type.',
  ]),
  partial(9, 'authority-uniqueness', 'Authority Uniqueness', ['logical-data-authority'], [
    'The current logical table ownership check does not prove all business, projection, cache, saga, API, and provider authority boundaries.',
  ]),
  missing(10, 'data-lifecycle-recovery', 'Data + Lifecycle + Deletion', [
    'No complete read-only validator covers retention class, lifecycle, legal hold, export/delete, tombstones, backup interaction, and purge verification for every data class.',
  ]),
  missing(11, 'schema-migration-compatibility', 'Schema / Migration / Compatibility', [
    'No complete read-only validator proves all domain schema versions, migration order, backfill, compatibility, verification, and rollback boundaries.',
    'Remote schema application and production DDL are intentionally not executed by this preflight.',
  ]),
  partial(12, 'api-contract-consistency', 'API Contract Consistency', ['api-contract-ci'], [
    'Existing API contract CI does not compare every endpoint DTO field, runtime handler, persistence mapping, and authorization behavior.',
  ]),
  partial(13, 'event-semantics', 'Event Semantics / Ordering / Replay / DLQ', ['contract-ci'], [
    'Contract schema validation is not a complete proof of producer/consumer runtime idempotency, ordering, replay, retry, and DLQ behavior.',
  ]),
  missing(14, 'cross-domain-saga', 'Cross-Domain Saga / Compensation', [
    'No complete validator proves command ownership, convergence, compensation ownership, timeout, and reconciliation for every cross-domain workflow.',
  ]),
  missing(15, 'unified-async-operation', 'Unified Async Operation', [
    'No complete validator proves stable operation identity, state, progress, retry/cancel, result references, expiry, and correlation across asynchronous workflows.',
  ]),
  partial(16, 'unified-error-state', 'Unified Error / State', ['contract-ci'], [
    'Enum/state-machine contract validation does not prove uniform public API and user-visible error behavior at runtime.',
  ]),
  partial(17, 'permission-security-privacy-scope', 'Permission / Security / Privacy / Tenant Scope', ['security-hardening', 'contract-ci'], [
    'Static security and authorization contract checks do not prove cross-tenant denial, delegation, break-glass audit, and all live authorization paths.',
  ]),
  missing(18, 'cache-invalidation', 'Cache / Invalidation / Hot-Key', [
    'No complete platform-wide validator covers authority version, cache scope, TTL/staleness, invalidation, stampede, hot-key, and rebuildability.',
  ]),
  missing(19, 'rate-quota', 'Rate / Quota / Traffic Shaping', [
    'No complete validator proves identity/resource/tenant keys, burst and sustained limits, fairness, retry semantics, and emergency throttling.',
  ]),
  missing(20, 'observability-slo', 'Observability / SLI / SLO', [
    'No complete validator proves request/correlation/trace IDs, metric naming, SLI/SLO, error budget, sampling, retention, and PII redaction.',
  ]),
  missing(21, 'localization-accessibility', 'Localization / Accessibility', [
    'No complete validator proves locale fallback, region/time/currency behavior, screen-reader, keyboard, focus, captions, motion, and touch-target acceptance.',
  ]),
  missing(22, 'feature-flag-policy-versioning', 'Feature Flag / Configuration / Policy Versioning', [
    'No complete validator proves owner, version, targeting, rollout, expiry, kill switch, audit, rollback, and schema compatibility for every flag/policy.',
  ]),
  partial(23, 'payload-boundary', 'Payload Boundary', ['upstream-immutability'], [
    'Upstream immutability is not a complete proof of supported extension boundaries and absence of runtime dependence on Payload internals.',
  ]),
  partial(24, 'cloudflare-runtime-boundary', 'Cloudflare Runtime Boundary', ['worker-database-boundary', 'worker-terminal-routing', 'three-client-boundary'], [
    'Existing checks cover only selected Worker/database/routing/client boundaries, not all runtime bindings, queue/service boundaries, and deployed topology.',
  ]),
  missing(25, 'oss-lifecycle-exit', 'OSS Registry / Lifecycle / Exit', [
    'No complete verifier checks every OSS component version, owner, security status, adapter isolation, and exit plan.',
  ]),
  partial(26, 'ux-center-traceability', 'UX / Center Traceability', ['three-client-boundary'], [
    'Three-client routing checks do not map every critical user journey through capability, runtime, risk, evidence, and acceptance.',
  ]),
  missing(27, 'reliability-dr-rollback', 'Reliability / DR / Rollback', [
    'No complete validator proves recovery objectives, backup restore evidence, failover, rollback targets, and disaster-recovery exercises.',
  ]),
  partial(28, 'test-acceptance-mapping', 'Test / Acceptance Mapping', ['api-contract-ci', 'entity-implementation-evidence'], [
    'Existing API/entity checks do not prove every L6 claim is mapped to a test, commit, CI run, and acceptance result.',
  ]),
  partial(29, 'existing-code-workflow-compatibility', 'Existing Code / Workflow Compatibility', ['repository-hygiene', 'contract-ci'], [
    'Repository hygiene and contract validation do not prove all current workflows and runtime implementations remain compatible with the entire contract set.',
  ]),
  missing(30, 'build-test-ci', 'Build / Type / Lint / Unit / Integration Checks', [
    'Full build/type/lint/unit/integration CI is a downstream CI gate and is not substituted by these static preflight probes.',
  ]),
  missing(31, 'deployment-dry-validation', 'Deployment Dry Validation', [
    'No safe, complete deployment dry-validation command has been admitted to this read-only allowlist.',
    'No deployment, production configuration change, remote DDL, or cutover is performed.',
  ]),
  {
    sequence: 32,
    id: 'final-cl-decision',
    name: 'Final CL Decision',
    coverage: 'DERIVED',
    validatorIds: [],
    blockers: ['Final CL decision is derived from checks 1–31; this inventory cannot grant implementation admission.'],
    check: 'derived-from-previous-checks',
  },
];

const ALLOWED_STATES = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT-APPLICABLE']);

export function classifyGateStatus(gate, validatorResults, presenceStatus = null) {
  if (presenceStatus === 'FAIL') return 'FAIL';
  const results = (gate.validatorIds ?? []).map((id) => validatorResults[id]?.status ?? 'BLOCKED');
  if (results.includes('FAIL')) return 'FAIL';
  if (gate.coverage === 'COMPLETE') {
    if (presenceStatus === 'PASS' && results.every((status) => status === 'PASS')) return 'PASS';
    return 'BLOCKED';
  }
  return 'BLOCKED';
}

export function summarizeOverallStatus(gates) {
  const statuses = gates.map((gate) => gate.status);
  if (statuses.length === 0) return 'BLOCKED';
  if (statuses.some((status) => !ALLOWED_STATES.has(status))) return 'FAIL';
  if (statuses.some((status) => status === 'FAIL')) return 'FAIL';
  if (statuses.some((status) => status === 'BLOCKED')) return 'BLOCKED';
  if (statuses.every((status) => status === 'PASS' || status === 'NOT-APPLICABLE')) return 'PASS';
  return 'BLOCKED';
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) return null;
  return (result.stdout ?? '').trim();
}

function checkRequiredContracts(root) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const checked = [];
  const missing = [];
  const invalidUtf8 = [];
  for (const file of REQUIRED_CONTRACTS) {
    const fullPath = path.join(root, file);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      missing.push(file);
      continue;
    }
    try {
      decoder.decode(fs.readFileSync(fullPath));
      checked.push(file);
    } catch {
      invalidUtf8.push(file);
    }
  }
  const status = missing.length || invalidUtf8.length ? 'FAIL' : 'PASS';
  return { status, expectedCount: REQUIRED_CONTRACTS.length, checkedCount: checked.length, checked, missing, invalidUtf8 };
}

function runValidator(root, validator, headSha, observedAt) {
  const fullPath = path.join(root, validator.file);
  if (!fs.existsSync(fullPath)) {
    return { id: validator.id, file: validator.file, status: 'BLOCKED', reason: 'Validator file is not present on the checked-out ref.' };
  }
  const safeEnv = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    CI: 'true',
    LUCKREAD_PREFLIGHT_READ_ONLY: 'true',
  };
  const result = spawnSync(process.execPath, [fullPath, ...validator.args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 8 * 1024 * 1024,
    env: safeEnv,
  });
  if (result.error) {
    const timedOut = result.error.code === 'ETIMEDOUT';
    return {
      id: validator.id,
      file: validator.file,
      status: timedOut ? 'BLOCKED' : 'FAIL',
      reason: result.error.message,
      commitSha: headSha,
      observedAt,
    };
  }
  return {
    id: validator.id,
    file: validator.file,
    status: result.status === 0 ? 'PASS' : 'FAIL',
    exitCode: result.status,
    signal: result.signal ?? null,
    commitSha: headSha,
    observedAt,
    stdout: (result.stdout ?? '').slice(-4000),
    stderr: (result.stderr ?? '').slice(-4000),
  };
}

export function buildPreflightReport({ root = process.cwd(), env = process.env, now = new Date() } = {}) {
  const headSha = git(root, ['rev-parse', 'HEAD']);
  const branch = git(root, ['branch', '--show-current']);
  const worktree = git(root, ['status', '--porcelain']);
  const eventSha = env.GITHUB_SHA || null;
  const githubRef = env.GITHUB_REF || null;
  const cleanWorktree = worktree === '';
  const mainRefAttested = githubRef === 'refs/heads/main' && Boolean(eventSha) && eventSha === headSha;
  const baseline = {
    headSha,
    eventSha,
    githubRef,
    localBranch: branch,
    cleanWorktree,
    mainRefAttested,
    status: !headSha || worktree === null || !cleanWorktree ? 'FAIL' : mainRefAttested ? 'PASS' : 'BLOCKED',
  };

  const observedAt = now.toISOString();
  const validatorResults = {};
  for (const validator of VALIDATORS) {
    validatorResults[validator.id] = runValidator(root, validator, headSha, observedAt);
  }

  const contractPresence = checkRequiredContracts(root);
  const gates = [];
  for (const definition of CHECKS) {
    const gate = { ...definition, blockers: [...definition.blockers], validatorIds: [...definition.validatorIds] };
    const presenceStatus = gate.id === 'cross-cutting-contract-presence' ? contractPresence.status : null;
    if (gate.id === 'repository-document-baseline') {
      gate.validatorIds = [...gate.validatorIds];
      gate.status = baseline.status === 'FAIL' || validatorResults['repository-hygiene'].status === 'FAIL'
        ? 'FAIL'
        : 'BLOCKED';
      if (!baseline.mainRefAttested) gate.blockers.push('Current main SHA is not attested by a refs/heads/main GitHub Actions run.');
      if (!baseline.cleanWorktree) gate.blockers.push('The checked-out worktree is not clean.');
    } else if (gate.sequence === 32) {
      gate.status = summarizeOverallStatus(gates);
      if (gate.status !== 'PASS') gate.blockers.push('Derived final decision is ' + gate.status + '; checks 1–31 are not all PASS/NOT-APPLICABLE.');
    } else {
      gate.status = classifyGateStatus(gate, validatorResults, presenceStatus);
    }
    if (gate.coverage === 'COMPLETE' && presenceStatus === 'PASS') {
      gate.evidence = {
        type: 'READ_ONLY_CONTRACT_PRESENCE_OBSERVATION',
        commitSha: headSha,
        observedAt,
        checkedCount: contractPresence.checkedCount,
        expectedCount: contractPresence.expectedCount,
      };
    }
    gates.push(gate);
  }

  const overallStatus = summarizeOverallStatus(gates);
  return {
    contract: 'docs/75-UNIFIED-CL-PREFLIGHT-AND-MACHINE-ADMISSION-CONTRACT-v1.0.md',
    mode: 'READ_ONLY_PREFLIGHT_INVENTORY_NOT_UNIFIED_CL',
    version: '1.0.0',
    generatedAt: observedAt,
    headSha,
    baseline,
    safety: {
      readOnly: true,
      validatorsAllowlisted: true,
      fileWritesPerformed: false,
      remoteDdlPerformed: false,
      deploymentPerformed: false,
      productionCutoverPerformed: false,
      realPaymentPerformed: false,
      unifiedClExecuted: false,
      implementationAdmissionGranted: false,
    },
    contractPresence,
    validatorResults,
    gates,
    overallStatus,
    decision: overallStatus === 'PASS' ? 'PREFLIGHT_COMPLETE_PENDING_UNIFIED_CL' : 'PREFLIGHT_' + overallStatus,
    exitCode: overallStatus === 'FAIL' ? 1 : overallStatus === 'BLOCKED' ? 2 : 0,
  };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  const report = buildPreflightReport();
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exitCode = report.exitCode;
}
