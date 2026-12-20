import { randomUUID } from 'node:crypto'
import { Pool, type Pool as PoolType } from 'pg'
import {
  createPostgresDeveloperAppRegistry,
  DeveloperAppRegistryError,
} from '../../src/neon/developer-app-registry-postgres.js'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}
function assertCode(expected: string, error: unknown): void {
  assert(error instanceof DeveloperAppRegistryError, 'expected DeveloperAppRegistryError')
  assert(error.code === expected, 'expected ' + expected + ', received ' + error.code)
}

const databaseUrl = process.env.W02_SCHEMA_DATABASE_URL
assert(databaseUrl, 'W02_SCHEMA_DATABASE_URL is required')
const parsed = new URL(databaseUrl)
assert(
  (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
    parsed.port === '5432' && parsed.pathname === '/luckread_schema',
  'DeveloperApp runtime rehearsal is restricted to disposable local luckread_schema PostgreSQL',
)

const pool = new Pool({ connectionString: databaseUrl, max: 1 })
const client = await pool.connect()
const subjectId = randomUUID()
const organizationId = 'developer-app-registry-fixture-org'
const registry = createPostgresDeveloperAppRegistry({
  query: client.query.bind(client),
} as unknown as PoolType)

try {
  const server = await client.query(
    "SELECT current_database() AS database_name, current_setting('server_version_num')::integer AS version_num",
  )
  assert(server.rows[0]?.database_name === 'luckread_schema', 'wrong database')
  assert(Number(server.rows[0]?.version_num) >= 180000, 'PostgreSQL 18 is required')

  await client.query('BEGIN')
  const now = new Date()
  await client.query(
    'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at, username, account_state, account_state_version) ' +
      "VALUES ($1, $2, $3, TRUE, $4, $4, NULL, 'ACTIVE', 1)",
    [subjectId, 'DeveloperApp registry rehearsal', subjectId + '@example.invalid', now],
  )

  const first = await registry.create({
    developerSubjectId: subjectId,
    developerOrganizationId: organizationId,
    slug: 'registry-app',
    displayName: 'Registry App',
    appType: 'MINI_APP',
  })
  assert(first.status === 'DRAFT' && first.version === 1, 'new app must begin as DRAFT version 1')
  assert(first.developerSubjectId === subjectId, 'owner subject must persist')
  assert(first.developerOrganizationId === organizationId, 'organization reference must persist')

  const replay = await registry.create({
    developerSubjectId: subjectId,
    developerOrganizationId: organizationId,
    slug: 'registry-app',
    displayName: 'Registry App',
    appType: 'MINI_APP',
  })
  assert(replay.id === first.id, 'exact create retry must return the original app')

  const second = await registry.create({
    developerSubjectId: subjectId,
    developerOrganizationId: organizationId,
    slug: 'other-app',
    displayName: 'Other App',
    appType: 'GAME',
  })
  assert(second.appType === 'GAME', 'game app type must persist')

  let caught: unknown
  try {
    await registry.create({
      developerSubjectId: subjectId,
      developerOrganizationId: organizationId,
      slug: 'registry-app',
      displayName: 'Duplicate',
      appType: 'MINI_APP',
    })
  } catch (error) { caught = error }
  assertCode('SLUG_CONFLICT', caught)

  const owned = await registry.getForOwner(first.id, subjectId)
  assert(owned.id === first.id, 'owner-scoped read failed')

  caught = undefined
  try { await registry.getForOwner(first.id, randomUUID()) } catch (error) { caught = error }
  assertCode('NOT_FOUND', caught)

  const updated = await registry.updateMetadata({
    id: first.id,
    developerSubjectId: subjectId,
    expectedVersion: 1,
    slug: 'registry-app-renamed',
    displayName: 'Registry App Renamed',
  })
  assert(updated.version === 2 && updated.slug === 'registry-app-renamed', 'optimistic update failed')

  caught = undefined
  try {
    await registry.updateMetadata({
      id: first.id,
      developerSubjectId: subjectId,
      expectedVersion: 1,
      slug: 'stale-update',
      displayName: 'Stale Update',
    })
  } catch (error) { caught = error }
  assertCode('VERSION_CONFLICT', caught)

  caught = undefined
  try {
    await registry.updateMetadata({
      id: first.id,
      developerSubjectId: subjectId,
      expectedVersion: 2,
      slug: 'other-app',
      displayName: 'Conflicting Slug',
    })
  } catch (error) { caught = error }
  assertCode('SLUG_CONFLICT', caught)

  await client.query('ROLLBACK')
  const residual = await client.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM developer_apps WHERE developer_subject_id = $1',
    [subjectId],
  )
  assert(residual.rows[0]?.count === '0', 'rehearsal must leave no DeveloperApp business data')
  process.stdout.write('W02_DEVELOPER_APP_POSTGRES18_RUNTIME_REHEARSAL_PASS\n')
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined)
  throw error
} finally {
  client.release()
  await pool.end()
}
