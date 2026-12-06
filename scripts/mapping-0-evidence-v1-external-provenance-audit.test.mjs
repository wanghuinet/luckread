import test from 'node:test'
import assert from 'node:assert/strict'
import { buildExternalEvidenceProvenanceAudit, renderExternalEvidenceProvenanceAuditMarkdown } from './mapping-0-evidence-v1-external-provenance-audit.mjs'

const sha = 'a'.repeat(40)
const registry = (records) => ({ version: '1.0', records })
const record = (evidenceId, sourceRef, commitSha = sha) => ({ evidenceId, type: 'INTEGRATION_TEST', sourceRef, commitSha })

test('checks run and artifact metadata, commit SHA, expiry, and repository-local exclusion', async () => {
  const calls = []
  const fixtures = new Map([
    ['https://api.github.com/repos/wanghuinet/luckread/actions/runs/101', {
      id: 101, status: 'completed', conclusion: 'success', head_sha: sha,
    }],
    ['https://api.github.com/repos/wanghuinet/luckread/actions/artifacts/201', {
      id: 201, name: 'proof.zip', expired: false,
      workflow_run: { id: 101, head_sha: sha },
    }],
    ['https://api.github.com/repos/wanghuinet/luckread/commits/' + sha, { sha }],
  ])
  const request = async (url) => { calls.push(url); return fixtures.get(url) ?? null }
  const audit = await buildExternalEvidenceProvenanceAudit(registry([
    record('EVD-RUN', 'https://github.com/wanghuinet/luckread/actions/runs/101'),
    record('EVD-ARTIFACT', 'https://github.com/wanghuinet/luckread/actions/runs/101/artifacts/201'),
    record('EVD-COMMIT', 'https://github.com/wanghuinet/luckread/commit/' + sha),
    record('EVD-LOCAL', 'artifacts/evidence/local.json'),
  ]), { repository: 'wanghuinet/luckread', token: 'test-token', request })

  assert.equal(audit.externalReferenceCount, 3)
  assert.equal(audit.uniqueActionsRunCount, 1)
  assert.equal(audit.uniqueArtifactCount, 1)
  assert.equal(audit.uniqueCommitReferenceCount, 1)
  assert.deepEqual(audit.records.map(x => x.auditStatus), [
    'RUN_METADATA_MATCH', 'ARTIFACT_METADATA_MATCH', 'COMMIT_METADATA_MATCH',
  ])
  assert.equal(calls.length, 3)
  assert.equal(audit.safeguards.artifactContentsDownloaded, false)
  assert.equal(audit.safeguards.writesPerformed, false)
})

test('detects SHA mismatch, artifact/run mismatch, and expired artifact', async () => {
  const b = 'b'.repeat(40)
  const request = async (url) => {
    if (url.endsWith('/actions/runs/102')) return { id: 102, status: 'completed', conclusion: 'success', head_sha: b }
    if (url.endsWith('/actions/runs/103')) return { id: 103, status: 'completed', conclusion: 'success', head_sha: sha }
    if (url.endsWith('/actions/artifacts/202')) return { id: 202, name: 'wrong-run.zip', expired: false, workflow_run: { id: 999, head_sha: sha } }
    if (url.endsWith('/actions/artifacts/203')) return { id: 203, name: 'expired.zip', expired: true, workflow_run: { id: 103, head_sha: sha } }
    return null
  }
  const audit = await buildExternalEvidenceProvenanceAudit(registry([
    record('EVD-SHA-MISMATCH', 'https://github.com/wanghuinet/luckread/actions/runs/102'),
    record('EVD-RUN-MISMATCH', 'https://github.com/wanghuinet/luckread/actions/runs/103/artifacts/202'),
    record('EVD-EXPIRED', 'https://github.com/wanghuinet/luckread/actions/runs/103/artifacts/203'),
  ]), { repository: 'wanghuinet/luckread', token: 'test-token', request })
  assert.deepEqual(audit.records.map(x => x.auditStatus), [
    'RUN_COMMIT_SHA_MISMATCH', 'ARTIFACT_RUN_MISMATCH', 'ARTIFACT_EXPIRED',
  ])
})

test('reports missing remote objects and rejects missing credentials', async () => {
  const missing = await buildExternalEvidenceProvenanceAudit(registry([
    record('EVD-MISSING-RUN', 'https://github.com/wanghuinet/luckread/actions/runs/404'),
    record('EVD-MISSING-ARTIFACT', 'https://github.com/wanghuinet/luckread/actions/runs/405/artifacts/406'),
  ]), { repository: 'wanghuinet/luckread', token: 'test-token', request: async () => null })
  assert.deepEqual(missing.records.map(x => x.auditStatus), ['RUN_NOT_FOUND', 'RUN_NOT_FOUND'])
  await assert.rejects(() => buildExternalEvidenceProvenanceAudit(registry([]), {
    repository: 'wanghuinet/luckread', token: '',
  }), /GITHUB_TOKEN is required/)
})

test('renders record-level metadata and explicitly states the audit limitations', async () => {
  const audit = await buildExternalEvidenceProvenanceAudit(registry([
    record('EVD-MD', 'https://github.com/wanghuinet/luckread/actions/runs/101'),
  ]), {
    repository: 'wanghuinet/luckread', token: 'test-token',
    request: async () => ({ id: 101, status: 'completed', conclusion: 'success', head_sha: sha }),
  })
  const markdown = renderExternalEvidenceProvenanceAuditMarkdown(audit)
  assert.match(markdown, /EVD-MD/)
  assert.match(markdown, /RUN_METADATA_MATCH/)
  assert.match(markdown, /does not prove/)
  assert.match(markdown, /No artifact archive is downloaded/)
})
