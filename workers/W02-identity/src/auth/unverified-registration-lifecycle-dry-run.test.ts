import { describe, expect, it, vi } from 'vitest'

import { runUnverifiedRegistrationLifecycleDryRun } from './unverified-registration-lifecycle-dry-run.js'

function assignment(roleId: string) {
  const now = new Date('2026-12-24T00:00:00.000Z')
  return {
    id: 'role-assignment-test',
    subjectId: 'test-subject',
    roleId,
    scopeType: 'global',
    scopeId: null,
    status: 'ACTIVE',
    validFrom: now,
    validUntil: null,
    createdAt: now,
    updatedAt: now,
  }
}

describe('unverified registration lifecycle dry run', () => {
  it('fails closed when the feature flag is missing or malformed', async () => {
    const query = vi.fn()
    const pool = { query } as never

    const missing = await runUnverifiedRegistrationLifecycleDryRun(pool, undefined)
    const malformed = await runUnverifiedRegistrationLifecycleDryRun(pool, 'yes')

    expect(missing.enabled).toBe(false)
    expect(malformed.enabled).toBe(false)
    expect(query).not.toHaveBeenCalled()
  })

  it('uses database time and counts only authoritative L0/L1 layers without exposing identities', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT NOW()')) {
        return { rows: [{ databaseNow: new Date('2026-12-24T00:00:00.000Z') }] }
      }
      if (sql.includes('FROM "user"')) {
        return {
          rows: [
            { id: 'pending-l1', accountState: 'PENDING_VERIFICATION', emailVerified: false },
            { id: 'pending-l2', accountState: 'PENDING_VERIFICATION', emailVerified: false },
            { id: 'pending-unresolved', accountState: 'PENDING_VERIFICATION', emailVerified: false },
          ],
        }
      }
      if (sql.includes('FROM role_assignments')) {
        const subjectId = (arguments[1] as unknown[] | undefined)?.[0]
        const roleId = subjectId === 'pending-l1' ? 'user'
          : subjectId === 'pending-l2' ? 'verified_user'
            : null
        return { rows: roleId ? [assignment(roleId)] : [] }
      }
      throw new Error('unexpected query')
    })
    const pool = { query } as never

    const result = await runUnverifiedRegistrationLifecycleDryRun(pool, 'true')

    expect(result).toEqual({
      enabled: true,
      scanned: 3,
      eligibleL0L1: 1,
      excludedL2OrHigher: 1,
      unresolvedLayer: 1,
      hasMore: false,
    })
    expect(JSON.stringify(result)).not.toContain('pending-l1')
    expect(JSON.stringify(result)).not.toContain('pending-l2')
  })

  it('bounds each cron scan to a fixed candidate batch', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT NOW()')) {
        return { rows: [{ databaseNow: new Date('2026-12-24T00:00:00.000Z') }] }
      }
      if (sql.includes('FROM "user"')) {
        return {
          rows: Array.from({ length: 51 }, (_, index) => ({
            id: 'pending-' + index,
            accountState: 'PENDING_VERIFICATION',
            emailVerified: false,
          })),
        }
      }
      if (sql.includes('FROM role_assignments')) return { rows: [assignment('user')] }
      throw new Error('unexpected query')
    })
    const pool = { query } as never

    const result = await runUnverifiedRegistrationLifecycleDryRun(pool, 'true')

    expect(result.scanned).toBe(50)
    expect(result.eligibleL0L1).toBe(50)
    expect(result.hasMore).toBe(true)
  })
})
