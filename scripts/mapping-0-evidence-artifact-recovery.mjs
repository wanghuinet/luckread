import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SHA256_RE = /^[a-f0-9]{64}$/
const SHA_RE = /^[a-f0-9]{40}$/

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function requireString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value
}

function isWithinRoot(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

async function inventoryDirectory(root, current = root, entries = []) {
  const children = await readdir(current, { withFileTypes: true })
  children.sort((a, b) => a.name.localeCompare(b.name))
  for (const child of children) {
    const absolute = path.join(current, child.name)
    const metadata = await lstat(absolute)
    if (metadata.isSymbolicLink()) {
      throw new Error(`symbolic links are not allowed in recovered artifacts: ${path.relative(root, absolute)}`)
    }
    if (metadata.isDirectory()) {
      await inventoryDirectory(root, absolute, entries)
      continue
    }
    if (!metadata.isFile()) {
      throw new Error(`non-regular artifact entry is not allowed: ${path.relative(root, absolute)}`)
    }
    const content = await readFile(absolute)
    entries.push({
      path: path.relative(root, absolute).split(path.sep).join('/'),
      sizeBytes: metadata.size,
      sha256: sha256(content),
    })
  }
  return entries
}

/**
 * Verifies a downloaded GitHub Actions artifact archive against GitHub's
 * artifact digest and inventories the extracted payload without interpreting
 * its claims or promoting any evidence record.
 */
export async function buildArtifactPayloadRecoveryManifest({
  archivePath,
  extractedDirectory,
  artifactMetadata,
  expectedArtifactId,
  expectedRunId,
} = {}) {
  requireString(archivePath, 'archivePath')
  requireString(extractedDirectory, 'extractedDirectory')
  if (!artifactMetadata || typeof artifactMetadata !== 'object' || Array.isArray(artifactMetadata)) {
    throw new TypeError('artifactMetadata must be a GitHub Actions artifact object')
  }

  const artifactId = String(artifactMetadata.id ?? '')
  const runId = String(artifactMetadata.workflow_run?.id ?? '')
  const runHeadSha = String(artifactMetadata.workflow_run?.head_sha ?? '').toLowerCase()
  const digest = String(artifactMetadata.digest ?? '').replace(/^sha256:/, '').toLowerCase()
  if (!/^\d+$/.test(artifactId)) throw new Error('artifact metadata id must be numeric')
  if (!/^\d+$/.test(runId)) throw new Error('artifact workflow_run.id must be numeric')
  if (!SHA_RE.test(runHeadSha)) throw new Error('artifact workflow_run.head_sha must be a 40-character SHA')
  if (!SHA256_RE.test(digest)) throw new Error('artifact metadata digest must contain a SHA-256 digest')
  if (artifactMetadata.expired === true) throw new Error('expired GitHub Actions artifacts cannot be recovered')
  if (expectedArtifactId != null && String(expectedArtifactId) !== artifactId) {
    throw new Error('artifact ID does not match the requested artifact')
  }
  if (expectedRunId != null && String(expectedRunId) !== runId) {
    throw new Error('artifact run ID does not match the requested workflow run')
  }

  const archive = await readFile(archivePath)
  const archiveSha256 = sha256(archive)
  const archiveDigestMatches = archiveSha256 === digest

  const root = await realpath(extractedDirectory)
  const rootMetadata = await lstat(root)
  if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
    throw new Error('extractedDirectory must resolve to a regular directory')
  }
  const files = await inventoryDirectory(root)
  if (files.length === 0) throw new Error('recovered artifact contains no regular files')

  return {
    format: 'LUCKREAD_ACTIONS_ARTIFACT_PAYLOAD_MANIFEST_V1',
    artifact: {
      artifactId,
      artifactName: artifactMetadata.name ?? null,
      workflowRunId: runId,
      workflowRunHeadSha: runHeadSha,
      createdAt: artifactMetadata.created_at ?? null,
      expiresAt: artifactMetadata.expires_at ?? null,
      expired: artifactMetadata.expired === true,
      expectedArchiveSha256: digest,
      observedArchiveSha256: archiveSha256,
      archiveDigestMatches,
    },
    payload: {
      extractedFileCount: files.length,
      totalBytes: files.reduce((total, file) => total + file.sizeBytes, 0),
      files,
    },
    assessment: {
      payloadIntegrity: archiveDigestMatches ? 'VERIFIED' : 'MISMATCH',
      claimSubstantiation: 'NOT_ASSESSED',
      sourceCommitApplicability: 'NOT_ASSESSED',
      migrationDisposition: 'QUARANTINED',
      v2EvidenceRecordsCreated: false,
      legacyRegistryModified: false,
      note: 'A matching archive digest proves byte integrity only. File hashes inventory extracted payloads; neither proves that payloads substantiate a historical claim or identify the implementation source actually tested.',
    },
  }
}

async function main() {
  const args = process.argv.slice(2)
  const value = (name) => {
    const index = args.indexOf(name)
    return index < 0 ? null : args[index + 1]
  }
  const archivePath = value('--archive')
  const extractedDirectory = value('--extracted-dir')
  const metadataPath = value('--metadata')
  if (!archivePath || !extractedDirectory || !metadataPath) {
    throw new Error('usage: node scripts/mapping-0-evidence-artifact-recovery.mjs --archive <artifact.zip> --extracted-dir <dir> --metadata <artifact-metadata.json> [--output <manifest.json>]')
  }
  const artifactMetadata = JSON.parse(await readFile(metadataPath, 'utf8'))
  const manifest = await buildArtifactPayloadRecoveryManifest({
    archivePath,
    extractedDirectory,
    artifactMetadata,
    expectedArtifactId: value('--artifact-id'),
    expectedRunId: value('--run-id'),
  })
  const outputPath = value('--output')
  const output = JSON.stringify(manifest, null, 2) + '\n'
  if (outputPath) {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(outputPath, output, { flag: 'wx' })
  } else {
    process.stdout.write(output)
  }
  if (!manifest.artifact.archiveDigestMatches) process.exitCode = 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error}\n`)
    process.exitCode = 1
  })
}
