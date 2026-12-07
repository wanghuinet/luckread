import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { buildArtifactPayloadRecoveryManifest } from './mapping-0-evidence-artifact-recovery.mjs'

const execFileAsync = promisify(execFile)
const API_ROOT = 'https://api.github.com'
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024

const PYTHON_SAFE_EXTRACTOR = String.raw`
import pathlib, stat, sys, zipfile
archive, destination = sys.argv[1], pathlib.Path(sys.argv[2])
destination.mkdir(parents=True, exist_ok=False)
seen, total = set(), 0
with zipfile.ZipFile(archive) as bundle:
    entries = bundle.infolist()
    if len(entries) > 5000:
        raise ValueError("artifact has too many ZIP entries")
    for item in entries:
        name = item.filename
        raw_parts = name.rstrip("/").split("/")
        if not name or "\\" in name or name.startswith("/") or any(part in ("", ".", "..") for part in raw_parts) or (raw_parts and ":" in raw_parts[0]):
            raise ValueError("unsafe ZIP entry path")
        if name in seen:
            raise ValueError("duplicate ZIP entry path")
        seen.add(name)
        mode = item.external_attr >> 16
        kind = stat.S_IFMT(mode)
        if kind == stat.S_IFLNK or (kind not in (0, stat.S_IFREG, stat.S_IFDIR)):
            raise ValueError("symlink or special ZIP entry is not allowed")
        total += item.file_size
        if total > 50 * 1024 * 1024:
            raise ValueError("artifact expands beyond the 50 MiB safety limit")
    for item in entries:
        target = destination.joinpath(*item.filename.rstrip("/").split("/"))
        if item.is_dir():
            target.mkdir(parents=True, exist_ok=True)
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        written = 0
        with bundle.open(item, "r") as source, open(target, "xb") as output:
            while True:
                chunk = source.read(1024 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > item.file_size or written > 50 * 1024 * 1024:
                    raise ValueError("ZIP entry expanded beyond its declared or allowed size")
                output.write(chunk)
        if written != item.file_size:
            raise ValueError("ZIP entry size does not match its central directory")
`

function parseArtifactReference(sourceRef, repository) {
  if (typeof sourceRef !== 'string') return null
  let url
  try { url = new URL(sourceRef) } catch { return null }
  if (url.hostname !== 'github.com') return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length < 5 || `${parts[0]}/${parts[1]}`.toLowerCase() !== repository.toLowerCase()) return null
  if (parts[2] !== 'actions' || parts[3] !== 'runs' || !/^\d+$/.test(parts[4])) return null
  let artifactId = parts[5] === 'artifacts' && /^\d+$/.test(parts[6] || '') ? parts[6] : null
  if (!artifactId) artifactId = url.hash.match(/^#artifact-(\d+)$/)?.[1] ?? null
  return { runId: parts[4], artifactId }
}

function createLimiter(limit) {
  let active = 0
  const waiting = []
  return async (task) => {
    if (active >= limit) await new Promise(resolve => waiting.push(resolve))
    active += 1
    try { return await task() }
    finally { active -= 1; waiting.shift()?.() }
  }
}

async function requestJson(url, token) {
  const response = await fetch(url, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`GitHub API request failed (${response.status})`)
  return response.json()
}

async function requestBinary(url, token) {
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
    redirect: 'follow',
  })
  if (!response.ok) throw new Error(`GitHub artifact download failed (${response.status})`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > MAX_ARCHIVE_BYTES) throw new Error('artifact archive exceeds the 100 MiB download limit')
  return bytes
}

export async function extractArtifactArchiveSafely(archivePath, destination) {
  await execFileAsync('python3', ['-c', PYTHON_SAFE_EXTRACTOR, archivePath, destination], {
    maxBuffer: 1024 * 1024,
  })
}

export async function buildEvidenceArtifactPayloadAudit(registry, {
  repository,
  token,
  jsonRequest = requestJson,
  binaryRequest = requestBinary,
  extractor = extractArtifactArchiveSafely,
  concurrency = 2,
} = {}) {
  if (!registry || registry.version !== '1.0' || !Array.isArray(registry.records)) {
    throw new TypeError('a v1 evidence registry with a records array is required')
  }
  if (typeof repository !== 'string' || !/^[^/]+\/[^/]+$/.test(repository)) {
    throw new TypeError('repository must be owner/name')
  }
  if (typeof token !== 'string' || token.trim() === '') throw new Error('GITHUB_TOKEN is required')

  const byArtifact = new Map()
  let runOnlyReferenceCount = 0
  for (const record of registry.records) {
    const parsed = parseArtifactReference(record.sourceRef, repository)
    if (!parsed) continue
    if (!parsed.artifactId) { runOnlyReferenceCount += 1; continue }
    const current = byArtifact.get(parsed.artifactId) ?? {
      artifactId: parsed.artifactId,
      runId: parsed.runId,
      evidenceRecords: [],
    }
    if (current.runId !== parsed.runId) throw new Error(`artifact ${parsed.artifactId} is referenced by multiple workflow runs`)
    current.evidenceRecords.push({
      evidenceId: record.evidenceId,
      registeredCommitSha: record.commitSha ?? null,
    })
    byArtifact.set(parsed.artifactId, current)
  }

  const limit = createLimiter(concurrency)
  const artifacts = await Promise.all([...byArtifact.values()].map(item => limit(async () => {
    const metadata = await jsonRequest(`${API_ROOT}/repos/${repository}/actions/artifacts/${item.artifactId}`, token)
    if (!metadata) return { ...item, status: 'ARTIFACT_NOT_FOUND', evidenceRecords: item.evidenceRecords }
    const actualRunId = String(metadata.workflow_run?.id ?? '')
    const runHeadSha = String(metadata.workflow_run?.head_sha ?? '').toLowerCase()
    const commitMatches = item.evidenceRecords.map(record => ({
      evidenceId: record.evidenceId,
      registeredCommitSha: record.registeredCommitSha,
      runHeadSha,
      matches: typeof record.registeredCommitSha === 'string' && record.registeredCommitSha.toLowerCase() === runHeadSha,
    }))
    if (String(metadata.id) !== item.artifactId || actualRunId !== item.runId) {
      return { ...item, status: 'ARTIFACT_IDENTITY_MISMATCH', actualRunId, runHeadSha, commitMatches }
    }
    if (metadata.expired === true) return { ...item, status: 'ARTIFACT_EXPIRED', actualRunId, runHeadSha, commitMatches }

    const archiveUrl = metadata.archive_download_url
    let parsedArchiveUrl
    try { parsedArchiveUrl = new URL(archiveUrl) } catch { parsedArchiveUrl = null }
    if (!parsedArchiveUrl || parsedArchiveUrl.origin !== API_ROOT ||
        parsedArchiveUrl.pathname !== `/repos/${repository}/actions/artifacts/${item.artifactId}/zip`) {
      return { ...item, status: 'ARCHIVE_URL_INVALID', actualRunId, runHeadSha, commitMatches }
    }

    const workingDirectory = await mkdtemp(path.join(tmpdir(), 'luckread-evidence-artifact-'))
    try {
      const archive = await binaryRequest(archiveUrl, token)
      if (!Buffer.isBuffer(archive) && !(archive instanceof Uint8Array)) {
        throw new TypeError('artifact download must return bytes')
      }
      if (archive.byteLength > MAX_ARCHIVE_BYTES) throw new Error('artifact archive exceeds the 100 MiB download limit')
      const expectedDigest = String(metadata.digest ?? '').replace(/^sha256:/, '').toLowerCase()
      if (!/^[a-f0-9]{64}$/.test(expectedDigest)) throw new Error('artifact metadata digest is missing or invalid')
      const observedDigest = createHash('sha256').update(archive).digest('hex')
      if (observedDigest !== expectedDigest) {
        return { ...item, status: 'ARCHIVE_DIGEST_MISMATCH', runHeadSha, commitMatches, expectedArchiveSha256: expectedDigest, observedArchiveSha256: observedDigest }
      }
      const archivePath = path.join(workingDirectory, 'artifact.zip')
      const extractedDirectory = path.join(workingDirectory, 'extracted')
      await writeFile(archivePath, archive, { flag: 'wx' })
      await extractor(archivePath, extractedDirectory)
      const manifest = await buildArtifactPayloadRecoveryManifest({
        archivePath,
        extractedDirectory,
        artifactMetadata: metadata,
        expectedArtifactId: item.artifactId,
        expectedRunId: item.runId,
      })
      return {
        ...item,
        status: manifest.artifact.archiveDigestMatches ? 'ARCHIVE_DIGEST_MATCH' : 'ARCHIVE_DIGEST_MISMATCH',
        runHeadSha,
        commitMatches,
        manifest,
      }
    } catch (error) {
      return { ...item, status: 'RECOVERY_FAILED', runHeadSha, commitMatches, error: String(error?.message ?? error).slice(0, 500) }
    } finally {
      await rm(workingDirectory, { recursive: true, force: true })
    }
  })))

  const statusCounts = Object.fromEntries([...new Set(artifacts.map(item => item.status))].sort().map(status => [
    status, artifacts.filter(item => item.status === status).length,
  ]))
  return {
    mode: 'READ_ONLY_V1_ARTIFACT_PAYLOAD_RECOVERY_AUDIT',
    repository,
    sourceRegistryVersion: registry.version,
    referencedArtifactCount: byArtifact.size,
    runOnlyReferenceCount,
    statusCounts,
    artifacts,
    safeguards: {
      artifactPayloadsDownloaded: true,
      archiveDigestsVerified: artifacts.filter(item => item.status === 'ARCHIVE_DIGEST_MATCH').length,
      claimSubstantiation: 'NOT_ASSESSED',
      sourceCommitApplicability: 'NOT_ASSESSED',
      v2EvidenceRecordsCreated: false,
      v1RegistryModified: false,
      writesPerformed: false,
      note: 'Artifact archives are downloaded, safely extracted and hashed. The audit does not infer assertion meaning, source-code applicability or evidence lifecycle status.',
    },
  }
}

async function main() {
  const args = process.argv.slice(2)
  const registryPath = args.find(value => !value.startsWith('--')) || 'contracts/evidence/mapping-0-evidence-registry.v1.json'
  const registry = JSON.parse(await readFile(registryPath, 'utf8'))
  const audit = await buildEvidenceArtifactPayloadAudit(registry, {
    repository: process.env.GITHUB_REPOSITORY || 'wanghuinet/luckread',
    token: process.env.GITHUB_TOKEN,
  })
  process.stdout.write(JSON.stringify(audit, null, 2) + '\n')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    process.stderr.write(`${error.stack || error}\n`)
    process.exitCode = 1
  })
}
