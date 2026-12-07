import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { parseExternalReference } from './mapping-0-evidence-v1-external-provenance-audit.mjs'

const DEFAULT_REGISTRY = 'contracts/evidence/mapping-0-evidence-registry.v1.json'
const API_ROOT = 'https://api.github.com'
const MAX_JOB_LOG_BYTES = 25 * 1024 * 1024
const SHA_RE = /^[a-f0-9]{40}$/
const execFileAsync = promisify(execFile)
const PYTHON_LOG_ARCHIVE_READER = "import stat, sys, zipfile\narchive = sys.argv[1]\nwith zipfile.ZipFile(archive) as bundle:\n    entries = [item for item in bundle.infolist() if not item.is_dir()]\n    if len(entries) > 100:\n        raise ValueError('job log archive contains too many files')\n    text_entries = [item for item in entries if item.filename.lower().endswith('.txt')]\n    selected = text_entries or entries\n    total = 0\n    output = []\n    for item in selected:\n        mode = item.external_attr >> 16\n        if stat.S_ISLNK(mode) or (stat.S_IFMT(mode) not in (0, stat.S_IFREG)):\n            raise ValueError('job log archive contains a non-regular entry')\n        total += item.file_size\n        if total > 25 * 1024 * 1024:\n            raise ValueError('expanded job logs exceed the 25 MiB safety limit')\n        with bundle.open(item, 'r') as source:\n            data = source.read(25 * 1024 * 1024 + 1)\n        if len(data) != item.file_size or len(data) > 25 * 1024 * 1024:\n            raise ValueError('job log entry size is invalid')\n        output.append(data)\n    sys.stdout.buffer.write(b'\\n'.join(output))"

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

async function defaultJsonRequest(url, token) {
  const response = await fetch(url, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  })
  if (response.status === 404) return null
  if (response.status === 403 || response.status === 429) {
    throw new Error(`GitHub API rate/permission response (${response.status})`)
  }
  if (!response.ok) throw new Error(`GitHub API request failed (${response.status})`)
  return response.json()
}

async function defaultLogRequest(url, token) {
  const response = await fetch(url, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
    redirect: 'follow',
  })
  if (response.status === 404) return null
  if (response.status === 403 || response.status === 429) {
    throw new Error(`GitHub job log rate/permission response (${response.status})`)
  }
  if (!response.ok) throw new Error(`GitHub job log request failed (${response.status})`)
  const declaredBytes = Number(response.headers.get('content-length') || 0)
  if (declaredBytes > MAX_JOB_LOG_BYTES) throw new Error('job log exceeds the 25 MiB safety limit')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > MAX_JOB_LOG_BYTES) throw new Error('job log exceeds the 25 MiB safety limit')
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const directory = await mkdtemp(path.join(tmpdir(), 'luckread-job-log-'))
    const archivePath = path.join(directory, 'job-logs.zip')
    try {
      await writeFile(archivePath, bytes, { flag: 'wx' })
      const { stdout } = await execFileAsync('python3', ['-c', PYTHON_LOG_ARCHIVE_READER, archivePath], {
        encoding: 'buffer',
        maxBuffer: MAX_JOB_LOG_BYTES + 1,
      })
      if (stdout.byteLength > MAX_JOB_LOG_BYTES) throw new Error('expanded job logs exceed the 25 MiB safety limit')
      return stdout.toString('utf8')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
  return new TextDecoder().decode(bytes)
}

function extractCheckRunId(checkRunUrl) {
  if (typeof checkRunUrl !== 'string') return null
  try {
    const pathname = new URL(checkRunUrl).pathname
    return pathname.match(/\\/check-runs\\/(\\d+)$/)?.[1] ?? null
  } catch {
    return null
  }
}

function stripLogPrefix(line) {
  return line.replace(/^\uFEFF?\d{4}-\d{2}-\d{2}T[^\s]+\s*/, '').replace(/\u001b\[[0-9;]*m/g, '')
}

/**
 * Extracts only checkout metadata for this repository. Raw job logs are never
 * returned or persisted because they may contain sensitive command output.
 */
export function extractRepositoryCheckoutEvidence(log, repository) {
  if (typeof log !== 'string') throw new TypeError('job log must be a string')
  if (typeof repository !== 'string' || !/^[^/]+\/[^/]+$/.test(repository)) {
    throw new TypeError('repository must be owner/name')
  }

  const checkouts = []
  let syncingRepository = null
  let currentCheckout = null
  const lines = log.split(/\r?\n/)

  for (let index = 0; index < lines.length; index += 1) {
    const line = stripLogPrefix(lines[index])
    const syncing = line.match(/^Syncing repository:\s*([^\s]+)/i)
    if (syncing) syncingRepository = syncing[1].replace(/\.git$/i, '').toLowerCase()

    if (line.includes('##[group]Checking out the ref')) {
      currentCheckout = {
        repository: syncingRepository,
        checkoutSha: null,
        checkoutShaSource: null,
        logLine: index + 1,
      }
      checkouts.push(currentCheckout)
      continue
    }

    if (!currentCheckout) continue

    if (line.includes('/git log -1 --format=%H')) {
      for (let next = index + 1; next < Math.min(lines.length, index + 5); next += 1) {
        const output = stripLogPrefix(lines[next]).trim()
        if (!output) continue
        if (SHA_RE.test(output)) {
          currentCheckout.checkoutSha = output
          currentCheckout.checkoutShaSource = 'GIT_LOG_HEAD'
        }
        break
      }
    }
  }

  const repositoryCheckouts = checkouts.filter(item =>
    item.repository === repository.toLowerCase() && SHA_RE.test(item.checkoutSha || '')
  )
  const observedShas = [...new Set(repositoryCheckouts.map(item => item.checkoutSha))]
  return {
    repository,
    checkoutCount: repositoryCheckouts.length,
    checkoutShas: observedShas,
    finalCheckoutSha: repositoryCheckouts.at(-1)?.checkoutSha ?? null,
    checkouts: repositoryCheckouts.map(item => ({
      checkoutSha: item.checkoutSha,
      checkoutShaSource: item.checkoutShaSource,
      logLine: item.logLine,
    })),
  }
}

export async function buildEvidenceV1JobLogRecoveryAudit(registry, {
  repository,
  token,
  jsonRequest = defaultJsonRequest,
  logRequest = defaultLogRequest,
  concurrency = 3,
} = {}) {
  if (!registry || registry.version !== '1.0' || !Array.isArray(registry.records)) {
    throw new TypeError('a v1 evidence registry with a records array is required')
  }
  if (typeof repository !== 'string' || !/^[^/]+\/[^/]+$/.test(repository)) {
    throw new TypeError('repository must be owner/name')
  }
  if (typeof token !== 'string' || token.trim() === '') throw new Error('GITHUB_TOKEN is required')

  const grouped = new Map()
  for (const record of registry.records) {
    const parsed = parseExternalReference(record.sourceRef, repository)
    if (parsed.kind !== 'ACTIONS_RUN') continue
    const group = grouped.get(parsed.runId) ?? { runId: parsed.runId, records: [] }
    group.records.push({
      evidenceId: record.evidenceId,
      registeredCommitSha: typeof record.commitSha === 'string' ? record.commitSha.toLowerCase() : null,
      artifactId: parsed.artifactId,
    })
    grouped.set(parsed.runId, group)
  }

  const runLimit = createLimiter(Math.max(1, Math.min(concurrency, 3)))
  const jobLimit = createLimiter(Math.max(1, Math.min(concurrency, 3)))
  const runs = await Promise.all([...grouped.values()].map(group => runLimit(async () => {
    let run
    try {
      run = await jsonRequest(`${API_ROOT}/repos/${repository}/actions/runs/${group.runId}`, token)
    } catch (error) {
      return { ...group, status: 'RUN_LOOKUP_FAILED', error: String(error?.message ?? error).slice(0, 300), jobs: [], records: group.records.map(record => ({ ...record, auditStatus: 'RUN_LOOKUP_FAILED', workflowHeadSha: null, workflowHeadMatchesRegisteredCommit: false, matchingSuccessfulJobs: [] })) }
    }
    if (!run) return { ...group, status: 'RUN_NOT_FOUND', jobs: [], records: group.records.map(record => ({ ...record, auditStatus: 'RUN_NOT_FOUND', workflowHeadSha: null, workflowHeadMatchesRegisteredCommit: false, matchingSuccessfulJobs: [] })) }

    let jobsResponse
    try {
      jobsResponse = await jsonRequest(`${API_ROOT}/repos/${repository}/actions/runs/${group.runId}/jobs?per_page=100`, token)
    } catch (error) {
      return {
        ...group,
        status: 'JOB_LIST_LOOKUP_FAILED',
        runHeadSha: run.head_sha?.toLowerCase?.() ?? null,
        runConclusion: run.conclusion ?? null,
        error: String(error?.message ?? error).slice(0, 300),
        jobs: [],
        records: group.records.map(record => ({ ...record, auditStatus: 'JOB_LIST_LOOKUP_FAILED', workflowHeadSha: run.head_sha?.toLowerCase?.() ?? null, workflowHeadMatchesRegisteredCommit: Boolean(run.head_sha && run.head_sha.toLowerCase() === record.registeredCommitSha), matchingSuccessfulJobs: [] })),
      }
    }

    const sourceJobs = Array.isArray(jobsResponse?.jobs) ? jobsResponse.jobs : []
    const jobs = await Promise.all(sourceJobs.map(job => jobLimit(async () => {
      let log
      try {
        log = await logRequest(`${API_ROOT}/repos/${repository}/actions/jobs/${job.id}/logs`, token)
      } catch (error) {
        return {
          jobId: String(job.id),
          checkRunId: extractCheckRunId(job.check_run_url),
          jobName: job.name ?? null,
          conclusion: job.conclusion ?? null,
          logStatus: 'LOG_LOOKUP_FAILED',
          error: String(error?.message ?? error).slice(0, 300),
          checkoutEvidence: null,
        }
      }
      if (typeof log !== 'string') {
        return {
          jobId: String(job.id),
          checkRunId: extractCheckRunId(job.check_run_url),
          jobName: job.name ?? null,
          conclusion: job.conclusion ?? null,
          logStatus: 'LOG_NOT_FOUND',
          checkoutEvidence: null,
        }
      }
      const checkoutEvidence = extractRepositoryCheckoutEvidence(log, repository)
      return {
        jobId: String(job.id),
        checkRunId: extractCheckRunId(job.check_run_url),
        jobName: job.name ?? null,
        conclusion: job.conclusion ?? null,
        logStatus: 'LOG_RECOVERED',
        logSha256: createHash('sha256').update(log).digest('hex'),
        logBytes: Buffer.byteLength(log),
        checkoutEvidence,
      }
    })))

    const runHeadSha = run.head_sha?.toLowerCase?.() ?? null
    const enrichedRecords = group.records.map(record => {
      const matchingJobs = jobs.filter(job =>
        job.logStatus === 'LOG_RECOVERED' &&
        job.conclusion === 'success' &&
        job.checkoutEvidence?.finalCheckoutSha === record.registeredCommitSha
      )
      const successfulCheckoutShas = [...new Set(jobs
        .filter(job => job.logStatus === 'LOG_RECOVERED' && job.conclusion === 'success')
        .map(job => job.checkoutEvidence?.finalCheckoutSha).filter(Boolean))]
      const hasRecoveredLogs = jobs.some(job => job.logStatus === 'LOG_RECOVERED')
      const auditStatus = run.conclusion !== 'success' ? 'RUN_NOT_SUCCESS'
        : matchingJobs.length > 0 ? 'SUCCESSFUL_JOB_CHECKOUT_MATCH'
          : successfulCheckoutShas.length > 0 ? 'JOB_CHECKOUT_SHA_MISMATCH'
            : hasRecoveredLogs ? 'NO_REPOSITORY_CHECKOUT_EVIDENCE'
              : jobs.length > 0 ? 'JOB_LOGS_UNAVAILABLE'
                : 'NO_JOBS_FOUND'
      return {
        evidenceId: record.evidenceId,
        artifactId: record.artifactId,
        registeredCommitSha: record.registeredCommitSha,
        workflowHeadSha: runHeadSha,
        workflowHeadMatchesRegisteredCommit: Boolean(runHeadSha && runHeadSha === record.registeredCommitSha),
        auditStatus,
        matchingSuccessfulJobs: matchingJobs.map(job => ({
          jobId: job.jobId,
          jobName: job.jobName,
          checkoutSha: job.checkoutEvidence.finalCheckoutSha,
        })),
      }
    })

    return {
      runId: group.runId,
      status: 'RUN_RECOVERED',
      runStatus: run.status ?? null,
      runConclusion: run.conclusion ?? null,
      workflowHeadSha: runHeadSha,
      records: enrichedRecords,
      jobs,
    }
  })))

  const recordResults = runs.flatMap(run => run.records ?? [])
  const statusNames = [...new Set(recordResults.map(record => record.auditStatus))].sort()
  const countsByAuditStatus = Object.fromEntries(statusNames.map(status => [
    status, recordResults.filter(record => record.auditStatus === status).length,
  ]))
  const jobLogCounts = {
    recovered: runs.reduce((count, run) => count + (run.jobs ?? []).filter(job => job.logStatus === 'LOG_RECOVERED').length, 0),
    unavailable: runs.reduce((count, run) => count + (run.jobs ?? []).filter(job => job.logStatus !== 'LOG_RECOVERED').length, 0),
  }

  return {
    mode: 'READ_ONLY_V1_JOB_LOG_CHECKOUT_PROVENANCE_AUDIT',
    repository,
    sourceRegistryVersion: registry.version,
    uniqueActionsRunCount: grouped.size,
    evidenceRecordCount: recordResults.length,
    jobLogCounts,
    countsByAuditStatus,
    runs,
    safeguards: {
      rawJobLogsPersisted: false,
      rawJobLogsReturned: false,
      jobLogSha256Calculated: true,
      workflowHeadAndJobCheckoutSeparated: true,
      evidenceRecordsCreated: false,
      evidenceStatusesChanged: false,
      v1RegistryModified: false,
      v2RegistryModified: false,
      writesPerformed: false,
      note: 'A matching successful job checkout identifies a source revision present in that job log. It does not by itself prove which assertions ran, which source revision each assertion exercised, or that the historical claim is substantiated.',
    },
  }
}

async function main() {
  const args = process.argv.slice(2)
  const registryPath = args.find(value => !value.startsWith('--')) || DEFAULT_REGISTRY
  const registry = JSON.parse(await readFile(registryPath, 'utf8'))
  const repository = process.env.GITHUB_REPOSITORY || 'wanghuinet/luckread'
  const audit = await buildEvidenceV1JobLogRecoveryAudit(registry, {
    repository,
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
