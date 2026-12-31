import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  classifyW02PostgresError,
  createW02RequestScopedEnv,
  getW02PostgresPool,
  isW02NeonRuntime,
  resolveW02DatabaseDriver,
} from './runtime.js'

describe('W02 PostgreSQL error diagnostics', () => {
  it('maps known connection failures to fixed labels without exposing raw details', () => {
    expect(classifyW02PostgresError(Object.assign(new Error('socket ECONNRESET at db.internal'), {
      code: 'ECONNRESET',
    }))).toEqual({
      errorType: 'Error',
      failureClass: 'CONNECTION_RESET',
      errorCode: 'ECONNRESET',
    })
    expect(classifyW02PostgresError(new Error('Cannot use a pool after calling end on the pool'))).toEqual({
      errorType: 'Error',
      failureClass: 'POOL_ALREADY_ENDED',
    })
    expect(classifyW02PostgresError(new Error('Client was closed and is not queryable'))).toEqual({
      errorType: 'Error',
      failureClass: 'CLIENT_ALREADY_CLOSED',
    })
  })

  it('does not return raw messages, hostnames, or unrecognized error codes', () => {
    const diagnostic = classifyW02PostgresError(Object.assign(
      new Error('postgres://secret@private-host/db failed with sensitive details'),
      { code: 'CUSTOM_SECRET_VALUE' },
    ))
    expect(diagnostic).toEqual({ errorType: 'Error', failureClass: 'UNCLASSIFIED' })
    expect(JSON.stringify(diagnostic)).not.toContain('private-host')
    expect(JSON.stringify(diagnostic)).not.toContain('secret')
  })
})

describe('W02 database driver selection', () => {
  it('requires explicit Neon selection and rejects missing or legacy D1 configuration', () => {
    expect(() => resolveW02DatabaseDriver({})).toThrow('W02_DATABASE_DRIVER_UNSUPPORTED')
    expect(() => resolveW02DatabaseDriver({ W02_DATABASE_DRIVER: 'd1' })).toThrow('W02_DATABASE_DRIVER_UNSUPPORTED')
    expect(resolveW02DatabaseDriver({ W02_DATABASE_DRIVER: 'neon' })).toBe('neon')
    expect(isW02NeonRuntime({ W02_DATABASE_DRIVER: 'neon' })).toBe(true)
  })

  it('rejects unknown drivers instead of silently selecting D1', () => {
    expect(() => resolveW02DatabaseDriver({ W02_DATABASE_DRIVER: 'postgres' })).toThrow(
      'W02_DATABASE_DRIVER_UNSUPPORTED',
    )
  })

  it('requires an explicit PostgreSQL Hyperdrive binding for Neon mode', () => {
    expect(isW02NeonRuntime({ W02_DATABASE_DRIVER: 'neon' })).toBe(true)
    expect(() => getW02PostgresPool({ W02_DATABASE_DRIVER: 'neon' })).toThrow(
      'W02_HYPERDRIVE_BINDING_REQUIRED',
    )
    expect(() => getW02PostgresPool({
      W02_DATABASE_DRIVER: 'neon',
      HYPERDRIVE: { connectionString: 'https://example.test/database' },
    })).toThrow('W02_HYPERDRIVE_CONNECTION_STRING_INVALID')
  })

  it('reuses one lazy Pool for the same Hyperdrive binding', async () => {
    const binding = { connectionString: 'postgresql://user:password@localhost:5432/luckread' }
    const env = { W02_DATABASE_DRIVER: 'neon', HYPERDRIVE: binding }
    const first = getW02PostgresPool(env)
    const second = getW02PostgresPool(env)
    expect(first).toBe(second)
    await first.end()
  })

  it('isolates PostgreSQL Pools between Worker invocation scopes', async () => {
    const env = {
      W02_DATABASE_DRIVER: 'neon',
      HYPERDRIVE: { connectionString: 'postgresql://user:password@localhost:5432/luckread' },
      AUTH013_QUEUE: { send: async () => undefined },
    }
    const firstInvocation = createW02RequestScopedEnv(env)
    const secondInvocation = createW02RequestScopedEnv(env)

    expect(firstInvocation).not.toBe(env)
    expect(firstInvocation.HYPERDRIVE).not.toBe(env.HYPERDRIVE)
    expect(secondInvocation.HYPERDRIVE).not.toBe(firstInvocation.HYPERDRIVE)
    expect(firstInvocation.AUTH013_QUEUE).toBe(env.AUTH013_QUEUE)

    const firstPool = getW02PostgresPool(firstInvocation)
    const secondPool = getW02PostgresPool(secondInvocation)
    expect(firstPool).toBe(getW02PostgresPool(firstInvocation))
    expect(secondPool).toBe(getW02PostgresPool(secondInvocation))
    expect(firstPool).not.toBe(secondPool)

    await Promise.all([firstPool.end(), secondPool.end()])
  })
})


describe('W02 production Neon Wrangler config', () => {
  it('declares zero production D1 bindings and retains the existing D1-01 Hyperdrive', () => {
    const config = JSON.parse(readFileSync(new URL('../../wrangler.neon.jsonc', import.meta.url), 'utf8'))
    expect(config.name).toBe('luckread-w02')
    expect(config.vars?.W02_DATABASE_DRIVER).toBe('neon')
    expect(config.d1_databases ?? []).toEqual([])
    expect(config.hyperdrive).toContainEqual({
      binding: 'HYPERDRIVE',
      id: 'f30f4ca1127042208ae7108722c1f531',
    })
    expect(config.queues?.producers).toEqual(expect.arrayContaining([
      { binding: 'AUTH013_QUEUE', queue: 'luckread-auth013-account-state' },
      { binding: 'AUTH013_PROJECTION_QUEUE', queue: 'luckread-auth013-account-state-projection' },
    ]))
  })
})

  it('composes the W02-owned registration operation store on the same Neon pool', async () => {
    const { getW02PostgresRuntime } = await import('./runtime.js')
    const binding = { connectionString: 'postgresql://user:password@localhost:5432/luckread' }
    const runtime = getW02PostgresRuntime({ W02_DATABASE_DRIVER: 'neon', HYPERDRIVE: binding })
    expect(runtime.registrationOperationStore).toEqual(expect.objectContaining({
      reserve: expect.any(Function),
      recordIdentityMaterialized: expect.any(Function),
      renewLease: expect.any(Function),
      claimProjectionEvents: expect.any(Function),
      acknowledgeProjectionEvent: expect.any(Function),
      retryProjectionEvent: expect.any(Function),
      replayDeadProjectionEvent: expect.any(Function),
      fail: expect.any(Function),
      complete: expect.any(Function),
    }))
    expect(runtime.registrationOperationStore).toBe(getW02PostgresRuntime({
      W02_DATABASE_DRIVER: 'neon', HYPERDRIVE: binding,
    }).registrationOperationStore)
    await runtime.pool.end()
  })
