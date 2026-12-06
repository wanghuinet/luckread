import { readFile, stat, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const defaultRegistryPath = 'contracts/evidence/mapping-0-evidence-registry.v1.json'

function isWithinRoot(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

/**
 * Inventory sourceRef availability in the checked-out repository.
 * This is a locator check only: existence never proves authenticity or admissibility.
 */
export async function buildEvidenceSourceRecoveryInventory(registry, repoRoot = process.cwd()) {
  if (!registry || typeof registry !== 'object' || Array.isArray(registry) ||
      registry.version !== '1.0' || !Array.isArray(registry.records)) {
    throw new TypeError('a v1 evidence registry with a records array is required')
  }

  const root = await realpath(repoRoot)
  const records = []
  const seen = new Set()

  for (const [index, sourceRecord] of registry.records.entries()) {
    if (!sourceRecord || typeof sourceRecord !== 'object' || Array.isArray(sourceRecord)) {
      throw new TypeError(`records[${index}] must be an object`)
    }
    const evidenceId = sourceRecord.evidenceId
    if (typeof evidenceId !== 'string' || evidenceId.trim() === '') {
      throw new TypeError(`records[${index}] has no evidenceId`)
    }
    if (seen.has(evidenceId)) throw new Error(`duplicate evidenceId: ${evidenceId}`)
    seen.add(evidenceId)

    const sourceRef = sourceRecord.sourceRef
    let locatorStatus = 'INVALID'
    let resolvedPath = null
    let entryType = null

    if (typeof sourceRef === 'string' && sourceRef.trim() !== '') {
      if (/^https?:\/\//i.test(sourceRef)) {
        locatorStatus = 'EXTERNAL'
      } else if (sourceRef.includes('\\') || path.isAbsolute(sourceRef)) {
        locatorStatus = 'UNSAFE_PATH'
      } else {
        const candidate = path.resolve(root, sourceRef)
        if (!isWithinRoot(root, candidate)) {
          locatorStatus = 'UNSAFE_PATH'
        } else {
          try {
            const actualPath = await realpath(candidate)
            if (!isWithinRoot(root, actualPath)) {
              locatorStatus = 'UNSAFE_PATH'
            } else {
              const metadata = await stat(actualPath)
              locatorStatus = 'PRESENT'
              entryType = metadata.isFile() ? 'FILE' : metadata.isDirectory() ? 'DIRECTORY' : 'OTHER'
              resolvedPath = path.relative(root, actualPath).split(path.sep).join('/')
            }
          } catch (error) {
            if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
              locatorStatus = 'MISSING'
            } else {
              throw error
            }
          }
        }
      }
    }

    records.push({
      evidenceId,
      legacyType: sourceRecord.type ?? null,
      sourceRef: typeof sourceRef === 'string' ? sourceRef : null,
      locatorStatus,
      resolvedPath,
      entryType,
      commitSha: sourceRecord.commitSha ?? null,
      timestamp: sourceRecord.timestamp ?? null,
    })
  }

  const countsByLocatorStatus = Object.fromEntries(
    ['PRESENT', 'MISSING', 'EXTERNAL', 'UNSAFE_PATH', 'INVALID'].map((status) => [
      status, records.filter((record) => record.locatorStatus === status).length,
    ]),
  )

  return {
    mode: 'READ_ONLY_LOCATOR_INVENTORY',
    sourceRegistryVersion: registry.version,
    totalSourceRecords: records.length,
    countsByLocatorStatus,
    records,
    safeguards: {
      repositoryFilesRead: false,
      sourceContentsInspected: false,
      historicalCommitCheckedOut: false,
      evidenceAdmissibilityDetermined: false,
      writesPerformed: false,
      note: 'PRESENT means only that the sourceRef resolves in this checkout. It does not establish that the source matches commitSha, timestamp, producer, or the historical claim.',
    },
  }
}

function markdownCell(value) {
  return String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ').replaceAll('\r', ' ')
}

export function renderEvidenceSourceRecoveryInventoryMarkdown(inventory) {
  const lines = [
    '# Evidence v1 Source Locator Inventory',
    '',
    '> Read-only locator check. Presence is not proof of provenance, correctness, or admissibility.',
    '',
    '## Summary',
    '',
    '| Locator status | Records |',
    '|---|---:|',
    ...Object.entries(inventory.countsByLocatorStatus).map(([status, count]) => `| ${status} | ${count} |`),
    `| Total | ${inventory.totalSourceRecords} |`,
    '',
    '## Record-level inventory',
    '',
    '| Evidence ID | Legacy type | Source ref | Locator status | Resolved path | Entry type | Commit SHA | Timestamp |',
    '|---|---|---|---|---|---|---|---|',
    ...inventory.records.map((record) => '| ' + [
      record.evidenceId, record.legacyType, record.sourceRef, record.locatorStatus,
      record.resolvedPath, record.entryType, record.commitSha, record.timestamp,
    ].map(markdownCell).join(' | ') + ' |'),
    '',
    '## Interpretation limits',
    '',
    '- PRESENT confirms only that a path exists in the current checkout.',
    '- MISSING means the locator did not resolve in the current checkout; it may still exist in historical Git objects or external artifacts.',
    '- EXTERNAL locators are not fetched or dereferenced.',
    '- UNSAFE_PATH and INVALID locators are never read.',
    '- No source contents are read, no historical evidence is reconstructed, and no v1/v2 registry is modified.',
    '',
  ]
  return lines.join('\n')
}

async function main() {
  const args = process.argv.slice(2)
  const format = args.includes('--format=markdown') ? 'markdown' : 'json'
  const registryPath = args.find((arg) => !arg.startsWith('--')) || defaultRegistryPath
  const registry = JSON.parse(await readFile(registryPath, 'utf8'))
  const inventory = await buildEvidenceSourceRecoveryInventory(registry)
  process.stdout.write(format === 'markdown'
    ? renderEvidenceSourceRecoveryInventoryMarkdown(inventory) + '\n'
    : JSON.stringify(inventory, null, 2) + '\n')
  if (inventory.records.length !== registry.records.length || inventory.safeguards.writesPerformed) {
    process.exitCode = 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error}\n`)
    process.exitCode = 1
  })
}
