import { Pool } from 'pg'

import { createPostgresAccountStateTransitionStore } from './account-state-transition-store-postgres.js'
import { createPostgresCreatorRoleGrantStore } from './creator-role-grant-store-postgres.js'
import { createPostgresMfaAuditOperationReceiptStore } from './mfa-audit-operation-receipts-postgres.js'
import { createPostgresMfaEnrollmentConfirmStore } from './mfa-enrollment-confirm-postgres.js'
import { createPostgresMfaEnrollmentStartStore } from './mfa-enrollment-start-postgres.js'
import { createPostgresMfaPendingRestartGrantStore } from './mfa-pending-restart-grant-postgres.js'
import {
  createPostgresMfaFactorStateStore,
  createPostgresMfaStatusStore,
} from './mfa-factor-state-postgres.js'
import { createPostgresPrincipalAuthorityStore } from './principal-authority-postgres.js'
import { createPostgresRegistrationRollbackStore } from './registration-rollback-postgres.js'
import { createPostgresRegistrationOperationStore } from './registration-operation-postgres.js'
import { createPostgresRegistrationConsentWriter } from './registration-consent-postgres.js'
import { createPostgresRoleLayerStore } from './role-layer-postgres.js'
import { createPostgresSessionListStore } from './session-list-postgres.js'
import { createPostgresSessionLogoutStore } from './session-logout-postgres-store.js'
import { createPostgresSessionRevocationStore } from './session-revocation-postgres-store.js'
import { createPostgresUsernameChangeStore } from './username-change-postgres.js'
import { createPostgresDeveloperAppRegistry } from './developer-app-registry-postgres.js'

export type W02DatabaseDriver = 'neon'

/**
 * Reduce PostgreSQL/transport errors to fixed, non-sensitive diagnostic labels.
 * Never emit driver messages, hostnames, SQL, parameters, or connection strings.
 */
export function classifyW02PostgresError(error: unknown): {
  errorType: string
  failureClass: string
  errorCode?: string
} {
  const value = error && typeof error === 'object'
    ? error as { name?: unknown; code?: unknown; message?: unknown }
    : {}
  const errorType = typeof value.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(value.name)
    ? value.name
    : 'UNKNOWN'
  const errorCode = typeof value.code === 'string' &&
    /^(ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|57P01|08000|08001|08003|08006|53300|57014)$/.test(value.code)
    ? value.code
    : undefined
  const message = typeof value.message === 'string' ? value.message.toLowerCase() : ''

  const failureClass =
    /cannot use a pool after calling end on the pool/.test(message) ? 'POOL_ALREADY_ENDED' :
    /client was closed and is not queryable/.test(message) ? 'CLIENT_ALREADY_CLOSED' :
    /connection terminated unexpectedly/.test(message) ? 'CONNECTION_TERMINATED_UNEXPECTEDLY' :
    /connection terminated/.test(message) ? 'CONNECTION_TERMINATED' :
    /connection timeout|timeout expired|timed out while connecting/.test(message) || errorCode === 'ETIMEDOUT' ? 'CONNECTION_TIMEOUT' :
    /timeout|timed out/.test(message) ? 'DATABASE_OPERATION_TIMEOUT' :
    errorCode === 'ECONNRESET' || errorCode === 'EPIPE' ? 'CONNECTION_RESET' :
    errorCode === 'ECONNREFUSED' ? 'CONNECTION_REFUSED' :
    errorCode === '57P01' ? 'DATABASE_ADMIN_SHUTDOWN' :
    errorCode === '53300' ? 'DATABASE_CONNECTION_LIMIT' :
    errorCode === '08000' || errorCode === '08001' || errorCode === '08003' || errorCode === '08006'
      ? 'DATABASE_CONNECTION_EXCEPTION'
      : 'UNCLASSIFIED'

  return { errorType, failureClass, ...(errorCode ? { errorCode } : {}) }
}

export type W02RuntimeEnv = {
  W02_DATABASE_DRIVER?: string
  CLOUDFLARE_ENV?: string
  HYPERDRIVE?: {
    connectionString?: string
  }
  W02_POSTGRES_RUNTIME_DIAGNOSTICS?: string
}

/**
 * Give each Worker invocation its own Hyperdrive binding identity.
 *
 * The WeakMap caches below are intentionally limited to this cloned binding:
 * callers within one invocation share a single Pool/Store/Better Auth graph,
 * while later fetch/queue/scheduled invocations cannot inherit stale clients.
 */
export function createW02RequestScopedEnv<T extends W02RuntimeEnv>(env: T): T {
  if (!env.HYPERDRIVE) return { ...env } as T
  return {
    ...env,
    HYPERDRIVE: { connectionString: env.HYPERDRIVE.connectionString },
  } as T
}

type InstrumentablePgClient = {
  query: (...args: unknown[]) => unknown
}

const instrumentedClients = new WeakSet<object>()

function pgOperationLabel(input: unknown): string {
  let statement = ''
  if (typeof input === 'string') statement = input
  else if (input && typeof input === 'object' && 'text' in input) {
    const text = (input as { text?: unknown }).text
    if (typeof text === 'string') statement = text
  }
  const operation = /^(SELECT|INSERT|UPDATE|DELETE|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|WITH)\b/i.exec(statement.trim())?.[1]
  return operation?.toUpperCase() ?? 'OTHER'
}

/**
 * Development-only PostgreSQL query tracing. It deliberately logs only the
 * SQL command category, completion/failure state and duration; never SQL text,
 * bound values, row data or connection credentials.
 */
function instrumentDevelopmentPgClient(client: object): void {
  if (instrumentedClients.has(client)) return
  instrumentedClients.add(client)

  const instrumentable = client as InstrumentablePgClient
  const originalQuery = instrumentable.query.bind(client)
  instrumentable.query = (...args: unknown[]) => {
    const operation = pgOperationLabel(args[0])
    const startedAt = Date.now()
    const logCompleted = () => console.info(JSON.stringify({
      event: 'w02.postgres.query_completed',
      operation,
      durationMs: Math.max(0, Date.now() - startedAt),
    }))
    const logFailed = (error: unknown) => console.error(JSON.stringify({
      event: 'w02.postgres.query_failed',
      operation,
      durationMs: Math.max(0, Date.now() - startedAt),
      errorType: error instanceof Error ? error.name : 'UNKNOWN',
    }))
    console.info(JSON.stringify({
      event: 'w02.postgres.query_started',
      operation,
    }))

    // Keep transaction-control calls completely transparent to Kysely/pg.
    // The development tracer must not wrap the pg Query/Promise object used
    // by the transaction state machine.
    if (operation === 'BEGIN' || operation === 'COMMIT' || operation === 'ROLLBACK') {
      const query = originalQuery(...args)
      if (query && typeof query === 'object' && 'once' in query &&
          typeof (query as { once?: unknown }).once === 'function') {
        const eventQuery = query as {
          once: (event: string, listener: (...values: unknown[]) => void) => unknown
        }
        eventQuery.once('end', () => console.info(JSON.stringify({
          event: 'w02.postgres.transaction_query_end',
          operation,
          durationMs: Math.max(0, Date.now() - startedAt),
        })))
        eventQuery.once('error', (error) => console.error(JSON.stringify({
          event: 'w02.postgres.transaction_query_error',
          operation,
          durationMs: Math.max(0, Date.now() - startedAt),
          errorType: error instanceof Error ? error.name : 'UNKNOWN',
        })))
      }
      return query
    }

    const callbackIndex = args.findIndex((value) => typeof value === 'function')
    if (callbackIndex >= 0) {
      const callback = args[callbackIndex] as (...callbackArgs: unknown[]) => unknown
      args[callbackIndex] = (...callbackArgs: unknown[]) => {
        if (callbackArgs[0]) logFailed(callbackArgs[0])
        else logCompleted()
        return callback(...callbackArgs)
      }
      try {
        return originalQuery(...args)
      } catch (error) {
        logFailed(error)
        throw error
      }
    }

    let result: unknown
    try {
      result = originalQuery(...args)
    } catch (error) {
      console.error(JSON.stringify({
        event: 'w02.postgres.query_failed',
        operation,
        errorType: error instanceof Error ? error.name : 'UNKNOWN',
      }))
      throw error
    }

    if (result && typeof result === 'object' && 'then' in result &&
        typeof (result as { then?: unknown }).then === 'function') {
      return Promise.resolve(result).then(
        (value) => {
          logCompleted()
          return value
        },
        (error: unknown) => {
          logFailed(error)
          throw error
        },
      )
    }

    logCompleted()
    return result
  }
}

// These caches are keyed by the invocation-scoped Hyperdrive binding created
// by createW02RequestScopedEnv(), never by the isolate-wide binding object.
const pools = new WeakMap<object, Pool>()
const runtimes = new WeakMap<object, ReturnType<typeof buildW02PostgresRuntime>>()
const bindingIds = new WeakMap<object, number>()
const poolIds = new WeakMap<object, number>()
let nextBindingId = 1
let nextPoolId = 1

function getDiagnosticId(map: WeakMap<object, number>, value: object, next: () => number): number {
  const existing = map.get(value)
  if (existing !== undefined) return existing
  const created = next()
  map.set(value, created)
  return created
}

function logRuntimeDiagnostic(env: W02RuntimeEnv, payload: Record<string, unknown>): void {
  if (env.W02_POSTGRES_RUNTIME_DIAGNOSTICS?.trim().toLowerCase() !== 'true') return
  console.info(JSON.stringify(payload))
}

/** W02 runtime is Neon-only. Missing and legacy D1 selections fail closed. */
export function resolveW02DatabaseDriver(env: W02RuntimeEnv): W02DatabaseDriver {
  const configured = env.W02_DATABASE_DRIVER?.trim().toLowerCase()
  if (configured !== 'neon') throw new Error('W02_DATABASE_DRIVER_UNSUPPORTED')
  return 'neon'
}

export function isW02NeonRuntime(env: W02RuntimeEnv): boolean {
  return resolveW02DatabaseDriver(env) === 'neon'
}

function validateHyperdriveConnectionString(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) {
    throw new Error('W02_HYPERDRIVE_CONNECTION_STRING_REQUIRED')
  }
  let target: URL
  try {
    target = new URL(value)
  } catch {
    throw new Error('W02_HYPERDRIVE_CONNECTION_STRING_INVALID')
  }
  if (
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !target.hostname ||
    target.pathname.length < 2
  ) {
    throw new Error('W02_HYPERDRIVE_CONNECTION_STRING_INVALID')
  }
  return value
}

export function getW02PostgresPool(env: W02RuntimeEnv): Pool {
  if (!isW02NeonRuntime(env)) {
    throw new Error('W02_POSTGRES_POOL_REQUIRES_NEON_DRIVER')
  }
  const binding = env.HYPERDRIVE
  if (!binding || typeof binding !== 'object') {
    throw new Error('W02_HYPERDRIVE_BINDING_REQUIRED')
  }

  const bindingId = getDiagnosticId(bindingIds, binding, () => nextBindingId++)
  const cached = pools.get(binding)
  if (cached) {
    const poolId = getDiagnosticId(poolIds, cached, () => nextPoolId++)
    logRuntimeDiagnostic(env, {
      event: 'w02.postgres.pool_cache_hit',
      bindingId,
      poolId,
    })
    return cached
  }

  const connectionString = validateHyperdriveConnectionString(binding.connectionString)
  const developmentDiagnostics = env.CLOUDFLARE_ENV?.trim().toLowerCase() === 'development'
  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
    // Local wrangler development connects directly to PostgreSQL rather than
    // through Hyperdrive's managed pool. Rotate direct sockets after each
    // checkout so a workerd request cannot leave a stale idle client for the
    // next request. This is intentionally development-only.
    ...(developmentDiagnostics ? { maxUses: 1 } : {}),
  })
  if (developmentDiagnostics) {
    console.info(JSON.stringify({ event: 'w02.postgres.pool_created' }))
    pool.on('connect', (client) => {
      instrumentDevelopmentPgClient(client)
      const diagnosticClient = client as unknown as {
        connection?: { stream?: { destroyed?: unknown; readable?: unknown; writable?: unknown } }
        on?: (event: string, listener: (...values: unknown[]) => void) => unknown
      }
      diagnosticClient.on?.('end', () => console.info(JSON.stringify({
        event: 'w02.postgres.client_end',
      })))
      console.info(JSON.stringify({ event: 'w02.postgres.connection_established' }))
    })
    pool.on('acquire', (client) => {
      const diagnosticClient = client as unknown as {
        connection?: { stream?: { destroyed?: unknown; readable?: unknown; writable?: unknown } }
      }
      const stream = diagnosticClient.connection?.stream
      console.info(JSON.stringify({
        event: 'w02.postgres.connection_acquired',
        streamDestroyed: typeof stream?.destroyed === 'boolean' ? stream.destroyed : null,
        streamReadable: typeof stream?.readable === 'boolean' ? stream.readable : null,
        streamWritable: typeof stream?.writable === 'boolean' ? stream.writable : null,
      }))
    })
    pool.on('remove', () => console.info(JSON.stringify({ event: 'w02.postgres.connection_removed' })))
  }
  pool.on('error', (error) => {
    console.error(JSON.stringify({
      event: 'w02.postgres.pool_error',
      ...classifyW02PostgresError(error),
    }))
  })
  pools.set(binding, pool)
  const poolId = getDiagnosticId(poolIds, pool, () => nextPoolId++)
  logRuntimeDiagnostic(env, {
    event: 'w02.postgres.pool_created',
    bindingId,
    poolId,
  })
  return pool
}

function buildW02PostgresRuntime(pool: Pool) {
  return {
    pool,
    accountStateTransitionStore: createPostgresAccountStateTransitionStore(pool),
    creatorRoleGrantStore: createPostgresCreatorRoleGrantStore(pool),
    mfaAuditOperationReceiptStore: createPostgresMfaAuditOperationReceiptStore(pool),
    mfaEnrollmentConfirmStore: createPostgresMfaEnrollmentConfirmStore(pool),
    mfaEnrollmentStartStore: createPostgresMfaEnrollmentStartStore(pool),
    mfaPendingRestartGrantStore: createPostgresMfaPendingRestartGrantStore(pool),
    mfaFactorStateStore: createPostgresMfaFactorStateStore(pool),
    mfaStatusStore: createPostgresMfaStatusStore(pool),
    principalAuthorityStore: createPostgresPrincipalAuthorityStore(pool),
    registrationRollbackStore: createPostgresRegistrationRollbackStore(pool),
    registrationOperationStore: createPostgresRegistrationOperationStore(pool),
    registrationConsentWriter: createPostgresRegistrationConsentWriter(pool),
    roleLayerStore: createPostgresRoleLayerStore(pool),
    sessionListStore: createPostgresSessionListStore(pool),
    sessionLogoutStore: createPostgresSessionLogoutStore(pool),
    sessionRevocationStore: createPostgresSessionRevocationStore(pool),
    usernameChangeStore: createPostgresUsernameChangeStore(pool),
    developerAppRegistry: createPostgresDeveloperAppRegistry(pool),
  }
}

/**
 * One adapter composition per invocation-scoped Hyperdrive binding. Every
 * store returned here targets the same D1-01 Neon database as Better Auth; no
 * route silently falls back to a different D1 authority in Neon mode.
 */
export function getW02PostgresRuntime(env: W02RuntimeEnv) {
  const binding = env.HYPERDRIVE
  if (!binding || typeof binding !== 'object') {
    throw new Error('W02_HYPERDRIVE_BINDING_REQUIRED')
  }
  const bindingId = getDiagnosticId(bindingIds, binding, () => nextBindingId++)
  const cached = runtimes.get(binding)
  if (cached) {
    const poolId = getDiagnosticId(poolIds, cached.pool, () => nextPoolId++)
    logRuntimeDiagnostic(env, {
      event: 'w02.postgres.runtime_cache_hit',
      bindingId,
      poolId,
    })
    return cached
  }
  const runtime = buildW02PostgresRuntime(getW02PostgresPool(env))
  runtimes.set(binding, runtime)
  const poolId = getDiagnosticId(poolIds, runtime.pool, () => nextPoolId++)
  logRuntimeDiagnostic(env, {
    event: 'w02.postgres.runtime_created',
    bindingId,
    poolId,
  })
  return runtime
}
