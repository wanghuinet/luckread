import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { buildArtifactPayloadRecoveryManifest } from './mapping-0-evidence-artifact-recovery.mjs'
import { parseExternalReference } from './mapping-0-evidence-v1-external-provenance-audit.mjs'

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

export function parseArtifactReferencesFromEvidenceNote(note) {
  if (typeof note !== 'string' || note.trim() === '') return []
  const references = []
  const pattern = /\\bArtifact\\s+(?:ID\\s*)?(\\d{6,})(?:\\s*[\\(\\[,;]?\\s*sha256\\s*[:=]\\s*([a-f0-9]{64})\\s*[\\)\\]]?)?/gi
  for (const match of note.matchAll(pattern)) {
    references.push({
      artifactId: match[1],
      sha256: match[2]?.toLowerCase() ?? null,
    })
  }
  return references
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
  let noteArtifactReferenceCount = 0
  for (const record of registry.records) {
    const parsed = parseExternalReference(record.sourceRef, repository)
    if (parsed.kind !== 'ACTIONS_RUN') continue

    const candidates = new Map()
    if (parsed.artifactId) {
      candidates.set(parsed.artifactId, {
        referenceSource: 'SOURCE_REF',
        noteSha256: null,
      })
    }
    for (const noteReference of parseArtifactReferencesFromEvidenceNote(record.note)) {
      const current = candidates.get(noteReference.artifactId)
      candidates.set(noteReference.artifactId, {
        referenceSource: current ? 'SOURCE_REF_AND_RECORD_NOTE' : 'RECORD_NOTE',
        noteSha256: noteReference.sha256 ?? current?.noteSha256 ?? null,
      })
    }
    if (candidates.size === 0) {
      runOnlyReferenceCount += 1
      continue
    }

    for (const [artifactId, reference] of candidates) {
      if (reference.referenceSource.includes('RECORD_NOTE')) noteArtifactReferenceCount += 1
      const current = byArtifact.get(artifactId) ?? {
        artifactId,
        runId: parsed.runId,
        evidenceRecords: [],
      }
      if (current.runId !== parsed.runId) {
        throw new Error(`artifact ${artifactId} is referenced by multiple workflow runs`)
      }
      const existing = current.evidenceRecords.find(item => item.evidenceId === record.evidenceId)
      if (existing) {
        if (reference.noteSha256 && existing.noteSha256 && reference.noteSha256 !== existing.noteSha256) {
          existing.noteSha256Conflict = true
        } else if (reference.noteSha256) {
          existing.noteSha256 = reference.noteSha256
        }
        if (existing.referenceSource !== reference.referenceSource) {
          existing.referenceSource = 'SOURCE_REF_AND_RECORD_NOTE'
        }
      } else {
        current.evidenceRecords.push({
          evidenceId: record.evidenceId,
          registeredCommitSha: record.commitSha ?? null,
          referenceSource: reference.referenceSource,
          noteSha256: reference.noteSha256,
          noteSha256Conflict: false,
        })
      }
      byArtifact.set(artifactId, current)
    }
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
    const metadataSha256 = String(metadata.digest ?? '').replace(/^sha256:/, '').toLowerCase()
    const noteDigestMatches = item.evidenceRecords.map(record => ({
      evidenceId: record.evidenceId,
      referenceSource: record.referenceSource,
      noteSha256: record.noteSha256,
      metadataSha256: /^[a-f0-9]{64}$/.test(metadataSha256) ? metadataSha256 : null,
      matches: record.noteSha256Conflict ? false
        : record.noteSha256 ? record.noteSha256 === metadataSha256
          : null,
    }))
    if (String(metadata.id) !== item.artifactId || actualRunId !== item.runId) {
      return { ...item, status: 'ARTIFACT_IDENTITY_MISMATCH', actualRunId, runHeadSha, commitMatches, noteDigestMatches }
    }
    if (metadata.expired === true) return { ...item, status: 'ARTIFACT_EXPIRED', actualRunId, runHeadSha, commitMatches, noteDigestMatches }

    const archiveUrl = metadata.archive_download_url
    let parsedArchiveUrl
    try { parsedArchiveUrl = new URL(archiveUrl) } catch { parsedArchiveUrl = null }
    if (!parsedArchiveUrl || parsedArchiveUrl.origin !== API_ROOT ||
        parsedArchiveUrl.pathname !== `/repos/${repository}/actions/artifacts/${item.artifactId}/zip`) {
      return { ...item, status: 'ARCHIVE_URL_INVALID', actualRunId, runHeadSha, commitMatches, noteDigestMatches }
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
        return { ...item, status: 'ARCHIVE_DIGEST_MISMATCH', runHeadSha, commitMatches, noteDigestMatches, expectedArchiveSha256: expectedDigest, observedArchiveSha256: observedDigest }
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
        noteDigestMatches,
        manifest,
      }
    } catch (error) {
      return { ...item, status: 'RECOVERY_FAILED', runHeadSha, commitMatches, noteDigestMatches, error: String(error?.message ?? error).slice(0, 500) }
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
    noteArtifactReferenceCount,
    noteDigestMismatchCount: artifacts.reduce((count, item) => count + (item.noteDigestMatches ?? []).filter(match => match.matches === false).length, 0),
    statusCounts,
    artifacts,
    safeguards: {
      artifactPayloadsDownloaded: true,
      artifactReferencesRecoveredFromRecordNotes: noteArtifactReferenceCount,
      noteDigestsComparedWithGitHubMetadata: true,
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
