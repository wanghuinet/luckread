import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const DEFAULT_REGISTRY = 'contracts/evidence/mapping-0-evidence-registry.v1.json'
const API_ROOT = 'https://api.github.com'

export function parseExternalReference(sourceRef, repository) {
  if (typeof sourceRef !== 'string') return { kind: 'INVALID' }
  if (!sourceRef.startsWith('http://') && !sourceRef.startsWith('https://')) return { kind: 'NOT_EXTERNAL' }
  let url
  try { url = new URL(sourceRef) } catch { return { kind: 'INVALID' } }
  if (url.hostname !== 'github.com') return { kind: 'UNSUPPORTED_EXTERNAL_REF' }
  const repoPath = url.pathname.split('/').filter(Boolean)
  if (repoPath.length < 2 || `${repoPath[0]}/${repoPath[1]}`.toLowerCase() !== repository.toLowerCase()) {
    return { kind: 'UNSUPPORTED_EXTERNAL_REF' }
  }

  if (repoPath[2] === 'actions' && repoPath[3] === 'runs' && /^\d+$/.test(repoPath[4] || '')) {
    const runId = repoPath[4]
    let artifactId = null
    if (repoPath[5] === 'artifacts' && /^\d+$/.test(repoPath[6] || '')) artifactId = repoPath[6]
    const fragmentArtifact = url.hash.match(/^#artifact-(\d+)$/)
    if (!artifactId && fragmentArtifact) artifactId = fragmentArtifact[1]
    return { kind: 'ACTIONS_RUN', runId, artifactId }
  }

  if (repoPath[2] === 'commit' && /^[a-f0-9]{40}$/i.test(repoPath[3] || '')) {
    return { kind: 'COMMIT', referencedSha: repoPath[3].toLowerCase() }
  }
  return { kind: 'UNSUPPORTED_EXTERNAL_REF' }
}

function createLimiter(limit) {
  let active = 0
  const waiting = []
  return async (task) => {
    if (active >= limit) await new Promise((resolve) => waiting.push(resolve))
    active += 1
    try { return await task() }
    finally {
      active -= 1
      waiting.shift()?.()
    }
  }
}

async function defaultRequest(url, token) {
  const response = await fetch(url, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  })
  if (response.status === 404) return null
  if (response.status === 403 || response.status === 429) {
    const detail = await response.text()
    throw new Error(`GitHub API rate/permission response (${response.status}): ${detail.slice(0, 300)}`)
  }
  if (!response.ok) {
    const detail = await response.text()
    throw new Error(`GitHub API request failed (${response.status}): ${detail.slice(0, 300)}`)
  }
  return response.json()
}

export async function buildExternalEvidenceProvenanceAudit(registry, {
  repository,
  token,
  request = defaultRequest,
  concurrency = 5,
} = {}) {
  if (!registry || registry.version !== '1.0' || !Array.isArray(registry.records)) {
    throw new TypeError('a v1 evidence registry with a records array is required')
  }
  if (typeof repository !== 'string' || !/^[^/]+\/[^/]+$/.test(repository)) {
    throw new TypeError('repository must be owner/name')
  }
  if (typeof token !== 'string' || token.trim() === '') {
    throw new Error('GITHUB_TOKEN is required for read-only Actions provenance verification')
  }

  const refs = registry.records.map((record) => ({
    record,
    parsed: parseExternalReference(record.sourceRef, repository),
  })).filter(({ parsed }) => parsed.kind !== 'NOT_EXTERNAL')
  const runIds = [...new Set(refs.filter(x => x.parsed.kind === 'ACTIONS_RUN').map(x => x.parsed.runId))]
  const artifactIds = [...new Set(refs.filter(x => x.parsed.kind === 'ACTIONS_RUN' && x.parsed.artifactId).map(x => x.parsed.artifactId))]
  const commitShas = [...new Set(refs.filter(x => x.parsed.kind === 'COMMIT').map(x => x.parsed.referencedSha))]
  const limit = createLimiter(concurrency)

  const [runs, artifacts, commits] = await Promise.all([
    Promise.all(runIds.map(id => limit(() => request(`${API_ROOT}/repos/${repository}/actions/runs/${id}`, token)))),
    Promise.all(artifactIds.map(id => limit(() => request(`${API_ROOT}/repos/${repository}/actions/artifacts/${id}`, token)))),
    Promise.all(commitShas.map(sha => limit(() => request(`${API_ROOT}/repos/${repository}/commits/${sha}`, token)))),
  ])
  const runById = new Map(runIds.map((id, i) => [id, runs[i]]))
  const artifactById = new Map(artifactIds.map((id, i) => [id, artifacts[i]]))
  const commitBySha = new Map(commitShas.map((sha, i) => [sha, commits[i]]))

  const records = refs.map(({ record, parsed }) => {
    const commitSha = typeof record.commitSha === 'string' ? record.commitSha.toLowerCase() : null
    let auditStatus
    let runStatus = null
    let runConclusion = null
    let observedHeadSha = null
    let artifactName = null
    let artifactExpired = null
    let observedRunId = null

    if (parsed.kind === 'ACTIONS_RUN') {
      const run = runById.get(parsed.runId)
      if (!run) {
        auditStatus = 'RUN_NOT_FOUND'
      } else {
        runStatus = run.status ?? null
        runConclusion = run.conclusion ?? null
        observedHeadSha = run.head_sha?.toLowerCase?.() ?? null
        if (observedHeadSha !== commitSha) {
          auditStatus = 'RUN_COMMIT_SHA_MISMATCH'
        } else if (parsed.artifactId) {
          const artifact = artifactById.get(parsed.artifactId)
          if (!artifact) {
            auditStatus = 'ARTIFACT_NOT_FOUND'
          } else {
            artifactName = artifact.name ?? null
            artifactExpired = artifact.expired ?? null
            observedRunId = artifact.workflow_run?.id == null ? null : String(artifact.workflow_run.id)
            const artifactHeadSha = artifact.workflow_run?.head_sha?.toLowerCase?.() ?? null
            if (observedRunId !== parsed.runId) auditStatus = 'ARTIFACT_RUN_MISMATCH'
            else if (artifactHeadSha !== commitSha) auditStatus = 'ARTIFACT_COMMIT_SHA_MISMATCH'
            else if (artifact.expired === true) auditStatus = 'ARTIFACT_EXPIRED'
            else auditStatus = 'ARTIFACT_METADATA_MATCH'
          }
        } else {
          auditStatus = 'RUN_METADATA_MATCH'
        }
      }
    } else if (parsed.kind === 'COMMIT') {
      const commit = commitBySha.get(parsed.referencedSha)
      observedHeadSha = commit?.sha?.toLowerCase?.() ?? null
      auditStatus = !commit ? 'COMMIT_NOT_FOUND'
        : parsed.referencedSha !== commitSha ? 'COMMIT_REFERENCE_SHA_MISMATCH'
          : observedHeadSha !== commitSha ? 'COMMIT_API_SHA_MISMATCH'
            : 'COMMIT_METADATA_MATCH'
    } else {
      auditStatus = parsed.kind
    }

    return {
      evidenceId: record.evidenceId,
      legacyType: record.type ?? null,
      sourceRef: record.sourceRef ?? null,
      commitSha,
      referenceKind: parsed.kind,
      runId: parsed.runId ?? null,
      artifactId: parsed.artifactId ?? null,
      observedRunId,
      runStatus,
      runConclusion,
      artifactName,
      artifactExpired,
      observedHeadSha,
      auditStatus,
    }
  })

  const statusNames = [...new Set(records.map(record => record.auditStatus))].sort()
  const countsByAuditStatus = Object.fromEntries(statusNames.map(status => [
    status, records.filter(record => record.auditStatus === status).length,
  ]))

  return {
    mode: 'READ_ONLY_EXTERNAL_PROVENANCE_METADATA_AUDIT',
    repository,
    sourceRegistryVersion: registry.version,
    externalReferenceCount: records.length,
    uniqueActionsRunCount: runIds.length,
    uniqueArtifactCount: artifactIds.length,
    uniqueCommitReferenceCount: commitShas.length,
    countsByAuditStatus,
    records,
    safeguards: {
      externalPagesFetched: false,
      artifactContentsDownloaded: false,
      sourcePayloadsInspected: false,
      registryRecordsModified: false,
      v2RecordsCreated: false,
      writesPerformed: false,
      note: 'Metadata agreement verifies only the GitHub run/artifact/commit locator and registered commit SHA. It does not inspect artifact payloads or prove that their contents substantiate the evidence claim.',
    },
  }
}

function cell(value) {
  return String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ').replaceAll('\r', ' ')
}

export function renderExternalEvidenceProvenanceAuditMarkdown(audit) {
  return [
    '# Evidence v1 External Provenance Metadata Audit',
    '',
    '> Read-only GitHub metadata check. A matching run or artifact SHA does not prove the artifact payload substantiates the evidence claim.',
    '',
    '## Summary',
    '',
    `- Repository: ${audit.repository}`,
    `- External references: ${audit.externalReferenceCount}`,
    `- Unique Actions runs checked: ${audit.uniqueActionsRunCount}`,
    `- Unique Artifacts checked: ${audit.uniqueArtifactCount}`,
    `- Unique commit references checked: ${audit.uniqueCommitReferenceCount}`,
    '',
    '| Audit status | Records |',
    '|---|---:|',
    ...Object.entries(audit.countsByAuditStatus).map(([status, count]) => `| ${status} | ${count} |`),
    '',
    '## Record-level results',
    '',
    '| Evidence ID | Reference kind | Run ID | Artifact ID | Audit status | Run status | Conclusion | Artifact | Expired | Registered SHA | Observed SHA | Source ref |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...audit.records.map(record => '| ' + [
      record.evidenceId, record.referenceKind, record.runId, record.artifactId,
      record.auditStatus, record.runStatus, record.runConclusion, record.artifactName,
      record.artifactExpired, record.commitSha, record.observedHeadSha, record.sourceRef,
    ].map(cell).join(' | ') + ' |'),
    '',
    '## Interpretation limits',
    '',
    '- RUN_METADATA_MATCH confirms that the Actions run exists and its head SHA matches the registered commit SHA.',
    '- ARTIFACT_METADATA_MATCH additionally confirms that the artifact exists, is not expired, and is associated with that run and SHA.',
    '- COMMIT_METADATA_MATCH confirms that the referenced GitHub commit exists and matches the registered SHA.',
    '- No artifact archive is downloaded or inspected; no evidence claim is promoted or reclassified.',
    '',
  ].join('\n')
}

async function main() {
  const args = process.argv.slice(2)
  const format = args.includes('--format=markdown') ? 'markdown' : 'json'
  const registryPath = args.find(arg => !arg.startsWith('--')) || DEFAULT_REGISTRY
  const registry = JSON.parse(await readFile(registryPath, 'utf8'))
  const repository = process.env.GITHUB_REPOSITORY || 'wanghuinet/luckread'
  const audit = await buildExternalEvidenceProvenanceAudit(registry, {
    repository,
    token: process.env.GITHUB_TOKEN,
  })
  process.stdout.write(format === 'markdown'
    ? renderExternalEvidenceProvenanceAuditMarkdown(audit) + '\n'
    : JSON.stringify(audit, null, 2) + '\n')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    process.stderr.write(`${error.stack || error}\n`)
    process.exitCode = 1
  })
}
