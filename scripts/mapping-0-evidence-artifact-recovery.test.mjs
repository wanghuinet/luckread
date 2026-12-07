import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildArtifactPayloadRecoveryManifest } from './mapping-0-evidence-artifact-recovery.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const runSha = 'a'.repeat(40)

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'luckread-artifact-recovery-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const archivePath = path.join(root, 'artifact.zip')
  const extractedDirectory = path.join(root, 'extracted')
  await mkdir(extractedDirectory)
  const payload = Buffer.from('original workflow output\n')
  await writeFile(archivePath, payload)
  await writeFile(path.join(extractedDirectory, 'probe.log'), payload)
  const artifactMetadata = {
    id: 123456,
    name: 'historical-evidence',
    digest: `sha256:${hash(payload)}`,
    expired: false,
    created_at: '2026-12-07T00:00:00Z',
    expires_at: '2027-01-06T00:00:00Z',
    workflow_run: { id: 654321, head_sha: runSha },
  }
  return { archivePath, extractedDirectory, artifactMetadata, payload }
}

test('verifies archive digest and inventories extracted payload without promotion', async (t) => {
  const input = await fixture(t)
  const manifest = await buildArtifactPayloadRecoveryManifest({
    ...input,
    expectedArtifactId: '123456',
    expectedRunId: '654321',
  })
  assert.equal(manifest.assessment.payloadIntegrity, 'VERIFIED')
  assert.equal(manifest.assessment.claimSubstantiation, 'NOT_ASSESSED')
  assert.equal(manifest.assessment.migrationDisposition, 'QUARANTINED')
  assert.equal(manifest.assessment.v2EvidenceRecordsCreated, false)
  assert.equal(manifest.payload.extractedFileCount, 1)
  assert.equal(manifest.payload.files[0].path, 'probe.log')
  assert.equal(manifest.payload.files[0].sha256, hash(input.payload))
})

test('rejects archive bytes that do not match GitHub artifact digest', async (t) => {
  const input = await fixture(t)
  await writeFile(input.archivePath, 'tampered archive')
  const manifest = await buildArtifactPayloadRecoveryManifest(input)
  assert.equal(manifest.assessment.payloadIntegrity, 'MISMATCH')
  assert.equal(manifest.assessment.migrationDisposition, 'QUARANTINED')
})

test('rejects artifact/run identity mismatches', async (t) => {
  const input = await fixture(t)
  await assert.rejects(
    buildArtifactPayloadRecoveryManifest({ ...input, expectedArtifactId: '999' }),
    /artifact ID does not match/,
  )
  await assert.rejects(
    buildArtifactPayloadRecoveryManifest({ ...input, expectedRunId: '999' }),
    /artifact run ID does not match/,
  )
})

test('rejects expired artifacts and malformed provenance metadata', async (t) => {
  const input = await fixture(t)
  await assert.rejects(
    buildArtifactPayloadRecoveryManifest({
      ...input,
      artifactMetadata: { ...input.artifactMetadata, expired: true },
    }),
    /expired/,
  )
  await assert.rejects(
    buildArtifactPayloadRecoveryManifest({
      ...input,
      artifactMetadata: { ...input.artifactMetadata, workflow_run: { id: 654321, head_sha: 'bad' } },
    }),
    /head_sha/,
  )
})

test('rejects symlinks and empty extracted payloads', async (t) => {
  const input = await fixture(t)
  await rm(path.join(input.extractedDirectory, 'probe.log'))
  await assert.rejects(buildArtifactPayloadRecoveryManifest(input), /no regular files/)
  await writeFile(path.join(input.extractedDirectory, 'probe.log'), 'safe')
  const linkPath = path.join(input.extractedDirectory, 'outside-link')
  try {
    await import('node:fs/promises').then(({ symlink }) => symlink(path.join(input.extractedDirectory, 'probe.log'), linkPath))
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return
    throw error
  }
  await assert.rejects(buildArtifactPayloadRecoveryManifest(input), /symbolic links/)
})
