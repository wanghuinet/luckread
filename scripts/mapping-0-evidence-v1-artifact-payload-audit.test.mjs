import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import os from 'node:os'
import path from 'node:path'
import { buildEvidenceArtifactPayloadAudit, extractArtifactArchiveSafely, parseArtifactReferencesFromEvidenceNote } from './mapping-0-evidence-v1-artifact-payload-audit.mjs'

const execFileAsync = promisify(execFile)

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

test('safe ZIP extractor rejects traversal and symbolic-link entries', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'luckread-safe-zip-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const archivePath = path.join(root, 'safe.zip')
  const destination = path.join(root, 'safe')
  const createZip = `import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("nested/output.txt","ok"); z.close()`
  await execFileAsync('python3', ['-c', createZip, archivePath])
  await extractArtifactArchiveSafely(archivePath, destination)
  assert.equal(await readFile(path.join(destination, 'nested/output.txt'), 'utf8'), 'ok')

  const traversalArchive = path.join(root, 'traversal.zip')
  const createTraversal = `import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("../escape.txt","bad"); z.close()`
  await execFileAsync('python3', ['-c', createTraversal, traversalArchive])
  await assert.rejects(
    extractArtifactArchiveSafely(traversalArchive, path.join(root, 'traversal')),
    /unsafe ZIP entry path/,
  )

  const symlinkArchive = path.join(root, 'symlink.zip')
  const createSymlink = `import sys,zipfile,stat; z=zipfile.ZipFile(sys.argv[1],"w"); i=zipfile.ZipInfo("link"); i.create_system=3; i.external_attr=(stat.S_IFLNK|0o777)<<16; z.writestr(i,"../outside"); z.close()`
  await execFileAsync('python3', ['-c', createSymlink, symlinkArchive])
  await assert.rejects(
    extractArtifactArchiveSafely(symlinkArchive, path.join(root, 'symlink')),
    /symlink or special ZIP entry/,
  )
})

test('recovers run-bound artifact IDs and SHA-256 hints from v1 evidence notes', async () => {
  let downloads = 0
  const note = `Read-only evidence. Artifact 9001 (sha256:${hash(archive)}).`
  const audit = await buildEvidenceArtifactPayloadAudit(registry([
    {
      evidenceId: 'EVD-NOTE-ARTIFACT',
      commitSha: 'a'.repeat(40),
      sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/8001',
      note,
    },
  ]), {
    repository, token: 'test-token',
    jsonRequest: async url => {
      assert.ok(url.endsWith('/actions/artifacts/9001'))
      return metadata
    },
    binaryRequest: async () => { downloads += 1; return archive },
    extractor: async (_archive, destination) => {
      await mkdir(destination)
      await writeFile(path.join(destination, 'output.log'), 'verified output')
    },
  })
  assert.equal(audit.referencedArtifactCount, 1)
  assert.equal(audit.runOnlyReferenceCount, 0)
  assert.equal(audit.noteArtifactReferenceCount, 1)
  assert.equal(audit.noteDigestMismatchCount, 0)
  assert.equal(audit.statusCounts.ARCHIVE_DIGEST_MATCH, 1)
  assert.equal(audit.artifacts[0].evidenceRecords[0].referenceSource, 'RECORD_NOTE')
  assert.equal(audit.artifacts[0].noteDigestMatches[0].matches, true)
  assert.equal(downloads, 1)
  assert.equal(audit.safeguards.v2EvidenceRecordsCreated, false)
})

test('keeps note digest conflicts visible without promoting artifact claims', async () => {
  const wrongDigest = 'f'.repeat(64)
  const audit = await buildEvidenceArtifactPayloadAudit(registry([
    {
      evidenceId: 'EVD-NOTE-DIGEST-MISMATCH',
      commitSha: 'a'.repeat(40),
      sourceRef: 'https://github.com/wanghuinet/luckread/actions/runs/8001',
      note: `Artifact 9001, sha256:${wrongDigest}`,
    },
  ]), {
    repository, token: 'test-token',
    jsonRequest: async () => metadata,
    binaryRequest: async () => archive,
    extractor: async (_archive, destination) => {
      await mkdir(destination)
      await writeFile(path.join(destination, 'output.log'), 'verified output')
    },
  })
  assert.equal(audit.statusCounts.ARCHIVE_DIGEST_MATCH, 1)
  assert.equal(audit.noteDigestMismatchCount, 1)
  assert.equal(audit.artifacts[0].noteDigestMatches[0].matches, false)
  assert.equal(audit.artifacts[0].manifest.assessment.migrationDisposition, 'QUARANTINED')
})

test('parses only explicit numeric artifact references from evidence notes', () => {
  assert.deepEqual(parseArtifactReferencesFromEvidenceNote(
    'Artifact 9001 (sha256:' + 'a'.repeat(64) + '); unrelated artifact wording without an ID.',
  ), [{ artifactId: '9001', sha256: 'a'.repeat(64) }])
  assert.deepEqual(parseArtifactReferencesFromEvidenceNote('No artifact identifier is recorded.'), [])
})
