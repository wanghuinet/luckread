import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const STAGED_WORKERS = Object.freeze([
  {
    worker: 'W01',
    script: 'luckread-w01-payload',
    configPath: 'workers/W01-payload/wrangler.neon.jsonc',
    binding: 'HYPERDRIVE',
    hyperdriveId: 'f30f4ca1127042208ae7108722c1f531',
    d1Bindings: [],
    driver: 'PAYLOAD_DATABASE_DRIVER',
    driverValue: 'neon',
  },
  {
    worker: 'W02',
    script: 'luckread-w02',
    configPath: 'workers/W02-identity/wrangler.neon.jsonc',
    binding: 'HYPERDRIVE',
    hyperdriveId: 'f30f4ca1127042208ae7108722c1f531',
    d1Bindings: [],
    driver: 'W02_DATABASE_DRIVER',
    driverValue: 'neon',
  },
  {
    worker: 'W03',
    script: 'luckread-w03',
    configPath: 'workers/W03-content/wrangler.jsonc',
    binding: 'HYPERDRIVE_CONTENT_PG',
    hyperdriveId: 'a0dfc535907942d8ab29375498cb2652',
    d1Bindings: [],
    driver: 'W03_CONTENT_READ_DRIVER',
    driverValue: 'neon',
  },
  {
    worker: 'W05',
    script: 'luckread-w05',
    configPath: 'workers/W05-social/wrangler.jsonc',
    binding: 'HYPERDRIVE_NEON_SOCIAL',
    hyperdriveId: 'f178312bbb3d4c53ae54f7de1984dbb8',
    d1Bindings: [],
  },
  {
    worker: 'W07',
    script: 'luckread-w07',
    configPath: 'workers/W07-subscription-commerce/wrangler.neon.jsonc',
    binding: 'HYPERDRIVE_FINANCE_DB',
    hyperdriveId: '2e6766188a90450ebd963fda6544a9e7',
    lifecycleState: 'DEPLOYED_REBIND_REQUIRED',
    additionalBindings: [{ binding: 'HYPERDRIVE_MEMBERSHIP_DB', hyperdriveId: 'f30f4ca1127042208ae7108722c1f531' }],
    d1Bindings: [],
  },
  {
    worker: 'W08',
    script: 'luckread-w08-creator',
    configPath: 'workers/W08-creator/wrangler.jsonc',
    binding: 'HYPERDRIVE',
    hyperdriveId: 'f30f4ca1127042208ae7108722c1f531',
    d1Bindings: [],
    driver: 'W08_DATABASE_DRIVER',
    driverValue: 'neon',
  },
])

export const ANALYTICS_RUNTIME_GUARD = Object.freeze({
  worker: 'W11',
  configPath: 'workers/W11-growth-campaign-analytics-operations/wrangler.jsonc',
  requiredHyperdriveBinding: 'HYPERDRIVE_ANALYTICS_PG',
  requiredHyperdriveId: '3eb2012cfbb04e429e18f8349377ffbc',
})

function parseConfig(raw, label) {
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw new Error(`Expected JSON-compatible Wrangler config for ${label}: ${error.message}`)
  }
}

export function verifyWorkerConfig(config, expected) {
  assert.equal(config.name, expected.script, `${expected.worker} Worker script name drifted`)

  const actualD1Bindings = (config.d1_databases ?? []).map((entry) => entry.binding).sort()
  assert.deepEqual(
    actualD1Bindings,
    [...expected.d1Bindings].sort(),
    `${expected.worker} production D1 binding set does not match the expected cutover state`,
  )

  const matching = (config.hyperdrive ?? []).filter((entry) => entry.binding === expected.binding)
  assert.equal(matching.length, 1, `${expected.worker} must declare exactly one ${expected.binding} binding`)
  assert.equal(matching[0].id, expected.hyperdriveId, `${expected.worker} Hyperdrive resource target drifted`)

  const additionalHyperdriveBindings = (expected.additionalBindings ?? []).map((item) => {
    const matches = (config.hyperdrive ?? []).filter((entry) => entry.binding === item.binding)
    assert.equal(matches.length, 1, `${expected.worker} must declare exactly one ${item.binding} binding`)
    assert.equal(matches[0].id, item.hyperdriveId, `${expected.worker} ${item.binding} Hyperdrive target drifted`)
    return { binding: item.binding, hyperdriveId: item.hyperdriveId }
  })

  const vars = config.vars ?? {}
  const configuredDriver = expected.driver ? (vars[expected.driver] ?? 'd1') : undefined
  if (expected.driver) {
    assert.equal(
      configuredDriver,
      expected.driverValue ?? 'd1',
      `${expected.worker} production database driver must be ${expected.driverValue ?? 'd1'}`,
    )
  }

  return {
    worker: expected.worker,
    script: config.name,
    binding: expected.binding,
    hyperdriveId: expected.hyperdriveId,
    ...(additionalHyperdriveBindings.length ? { additionalHyperdriveBindings } : {}),
    ...(expected.driver ? { configuredDriver } : {}),
    d1FallbackBindings: actualD1Bindings,
  }
}

export async function inspectNeonWorkerHyperdriveStaging(rootDir = REPO_ROOT) {
  const workers = []
  for (const expected of STAGED_WORKERS) {
    const raw = await readFile(path.join(rootDir, expected.configPath), 'utf8')
    workers.push(verifyWorkerConfig(parseConfig(raw, expected.configPath), expected))
  }

  const analyticsRaw = await readFile(path.join(rootDir, ANALYTICS_RUNTIME_GUARD.configPath), 'utf8')
  const analyticsConfig = parseConfig(analyticsRaw, ANALYTICS_RUNTIME_GUARD.configPath)
  const analyticsD1Bindings = (analyticsConfig.d1_databases ?? []).map((entry) => entry.binding)
  const analyticsHyperdrive = analyticsConfig.hyperdrive ?? []
  assert.deepEqual(analyticsD1Bindings, [], 'W11 production config must have no Cloudflare D1 bindings')
  assert.equal(analyticsConfig.vars?.W11_DATABASE_DRIVER, 'neon', 'W11 must select its Neon runtime')
  assert.equal(analyticsConfig.vars?.W11_ANALYTICS_INGEST_ENABLED, 'false', 'W11 analytics ingestion must remain disabled')
  assert.equal(analyticsHyperdrive.length, 1, 'W11 must declare exactly one analytics Hyperdrive binding')
  assert.ok(analyticsHyperdrive.some((item) =>
    item.binding === ANALYTICS_RUNTIME_GUARD.requiredHyperdriveBinding &&
    item.id === ANALYTICS_RUNTIME_GUARD.requiredHyperdriveId), 'W11 Neon analytics Hyperdrive target drifted')

  return {
    schemaVersion: 1,
    status: 'MIXED_STAGED_AND_DEPLOYED_REPAIR_REQUIRED',
    stagedWorkerCount: workers.length,
    workers,
    analyticsRuntime: {
      worker: ANALYTICS_RUNTIME_GUARD.worker,
      hyperdriveBinding: ANALYTICS_RUNTIME_GUARD.requiredHyperdriveBinding,
      hyperdriveId: ANALYTICS_RUNTIME_GUARD.requiredHyperdriveId,
      d1FallbackBindings: analyticsD1Bindings,
      hyperdriveStaged: true,
      runtimeIngestionEnabled: false,
    },
    expectedD1BindingSetsVerified: true,
    runtimeDriversEnabled: false,
    productionDeployPerformed: true,
    productionCutoverPerformed: true,
    productionRepairRequired: true,
    businessDataImported: false,
  }
}

async function main() {
  const result = await inspectNeonWorkerHyperdriveStaging()
  console.log(JSON.stringify(result, null, 2))
  console.log('NEON_WORKER_HYPERDRIVE_STAGING=PASS')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main()
}
