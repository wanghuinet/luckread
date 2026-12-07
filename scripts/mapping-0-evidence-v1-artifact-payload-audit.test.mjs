import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildEvidenceArtifactPayloadAudit } from './mapping-0-evidence-v1-artifact-payload-audit.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
const repository = 'wanghuinet/luckread'
const archive = Buffer.from('test archive bytes')
const metadata = {
  id: 9001,
  name: 'test-artifact',
  digest: `sha256:${hash(archive)}`,
  expired: false,
  archive_download_url: 'https://api.github.com/repos/wanghuinet/luckread/actions/artifacts/9001/zip',
  workflow_run: { id: 8001, head_sha: 'a'.repeat(40) },
}
const registry = records => ({ version: '1.0', records })

test('downloads each unique referenced artifact once and preserves quarantine', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'luckread-payload-audit-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let metadataCalls = 0, downloadCalls = 0
  const audit = await buildEvidenceArtifactPayloadAudit(registry([
    { evidenceId: 'EVD-1', commitSha: 'a'.repeat(40), sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/8001/artifacts/9001' },
    { evidenceId: 'EVD-2', commitSha: 'a'.repeat(40), sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/8001/artifacts/9001' },
  ]), {
    repository, token: 'test-token',
    jsonRequest: async () => { metadataCalls += 1; return metadata },
    binaryRequest: async () => { downloadCalls += 1; return archive },
    extractor: async (_archive, destination) => {
      await mkdir(destination)
      await writeFile(path.join(destination, 'output.log'), 'verified output')
    },
  })
  assert.equal(metadataCalls, 1)
  assert.equal(downloadCalls, 1)
  assert.equal(audit.referencedArtifactCount, 1)
  assert.equal(audit.statusCounts.ARCHIVE_DIGEST_MATCH, 1)
  assert.equal(audit.artifacts[0].evidenceRecords.length, 2)
  assert.equal(audit.artifacts[0].manifest.assessment.migrationDisposition, 'QUARANTINED')
  assert.equal(audit.safeguards.v2EvidenceRecordsCreated, false)
})

test('reports missing and expired artifacts without attempting downloads', async () => {
  let downloads = 0
  const records = [
    { evidenceId: 'EVD-MISSING', commitSha: 'b'.repeat(40), sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/8002/artifacts/9002' },
    { evidenceId: 'EVD-EXPIRED', commitSha: 'c'.repeat(40), sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/8003/artifacts/9003' },
  ]
  const audit = await buildEvidenceArtifactPayloadAudit(registry(records), {
    repository, token: 'test-token',
    jsonRequest: async url => url.endsWith('/9002') ? null : { ...metadata, id: 9003, expired: true, workflow_run: { id: 8003, head_sha: 'c'.repeat(40) } },
    binaryRequest: async () => { downloads += 1; return archive },
  })
  assert.equal(audit.statusCounts.ARTIFACT_NOT_FOUND, 1)
  assert.equal(audit.statusCounts.ARTIFACT_EXPIRED, 1)
  assert.equal(downloads, 0)
})

test('quarantines archive digest mismatches and records source SHA mismatches', async () => {
  let extractions = 0
  const audit = await buildEvidenceArtifactPayloadAudit(registry([
    { evidenceId: 'EVD-SHA', commitSha: 'f'.repeat(40), sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/8001/artifacts/9001' },
  ]), {
    repository, token: 'test-token',
    jsonRequest: async () => metadata,
    binaryRequest: async () => Buffer.from('tampered'),
    extractor: async (_archive, destination) => {
      extractions += 1
      await mkdir(destination)
      await writeFile(path.join(destination, 'output.log'), 'untrusted output')
    },
  })
  assert.equal(audit.statusCounts.ARCHIVE_DIGEST_MISMATCH, 1)
  assert.equal(audit.artifacts[0].commitMatches[0].matches, false)
  assert.equal(audit.artifacts[0].manifest, undefined)
  assert.equal(extractions, 0)
})

test('rejects invalid registry and artifact references without external calls', async () => {
  await assert.rejects(
    buildEvidenceArtifactPayloadAudit({ version: '2.0', records: [] }, { repository, token: 'x' }),
    /v1 evidence registry/,
  )
  const audit = await buildEvidenceArtifactPayloadAudit(registry([
    { evidenceId: 'EVD-URL', sourceRef: 'https://example.com/not-a-github-artifact' },
    { evidenceId: 'EVD-RUN', sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/8001' },
  ]), {
    repository, token: 'test-token',
    jsonRequest: async () => { throw new Error('should not be called') },
  })
  assert.equal(audit.referencedArtifactCount, 0)
  assert.equal(audit.runOnlyReferenceCount, 1)
})
