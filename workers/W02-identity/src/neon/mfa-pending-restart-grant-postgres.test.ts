import { describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import type { MfaAuditEvent } from '../auth/mfa-audit-events.js'
import {
  consumeMfaPendingRestartGrantPostgres,
  issueMfaPendingRestartGrantPostgres,
} from './mfa-pending-restart-grant-postgres.js'

const now = new Date('2026-12-31T00:00:00.000Z')
const userId = 'user-12345678'
const sessionId = 'session-12345678'
const encryptedSecret = 'better-auth-encrypted-factor-secret'
const factorFingerprint = async (value: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function makeEvent(grantHash: string): MfaAuditEvent {
  return {
    eventId: 'evt_' + 'a'.repeat(32),
    eventType: 'auth.mfa.enrollment_started',
    schemaVersion: '1.0',
    producer: 'W02',
    resourceType: 'User',
    resourceId: userId,
    occurredAt: now.toISOString(),
    publishedAt: now.toISOString(),
    correlationId: 'mfa-restart-test-correlation',
    causationId: 'mfa-restart-test-causation',
    idempotencyKey: 'mfa-pending-restart:' + grantHash,
    attempt: 1,
    sourceVersion: 1,
    actor: { actorId: userId, actorType: 'user' },
    payload: {
      operationId: 'authMfaEnrollmentStart',
      result: 'started',
      reasonCode: 'PENDING_ENROLLMENT_RESTARTED',
      factorState: 'PENDING_VERIFICATION',
    },
  }
}

function makePool(options: {
  user?: Record<string, unknown> | null
  factor?: Record<string, unknown> | null
  session?: Record<string, unknown> | null
  grant?: Record<string, unknown> | null
  consumedRowCount?: number
  consumedGrant?: boolean
  factorDeleteRowCount?: number
  reservationRowCount?: number
  auditRowCount?: number
} = {}) {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: null }
      if (sql.includes('SELECT account_state AS "accountState"')) {
        return { rows: options.user === undefined ? [{
          accountState: 'ACTIVE', twoFactorEnabled: false, enrollmentKeyHash: 'a'.repeat(64),
          confirmationKeyHash: null, confirmationRequestHash: null,
        }] : options.user ? [options.user] : [], rowCount: options.user === null ? 0 : 1 }
      }
      if (sql.includes('SELECT grant_id AS "grantId" FROM public.auth_mfa_pending_restart_grants') &&
          sql.includes('consumed_at IS NOT NULL')) {
        return { rows: options.consumedGrant ? [{ grantId: 'grant-recently-consumed' }] : [], rowCount: options.consumedGrant ? 1 : 0 }
      }
      if (sql.includes('SELECT id, secret, verified FROM public."twoFactor"')) {
        return { rows: options.factor === undefined ? [{
          id: 'factor-12345678', secret: encryptedSecret, verified: false,
        }] : options.factor ? [options.factor] : [], rowCount: options.factor === null ? 0 : 1 }
      }
      if (sql.includes('SELECT id FROM public."session"')) {
        return { rows: options.session === null ? [] : [{ id: sessionId }], rowCount: options.session === null ? 0 : 1 }
      }
      if (sql.startsWith('INSERT INTO public.auth_mfa_pending_restart_grants')) {
        return { rows: [{ grantId: 'grant-12345678' }], rowCount: 1 }
      }
      if (sql.includes('SELECT grant_id AS "grantId"')) {
        return { rows: options.grant === undefined ? [{
          grantId: 'grant-12345678',
          factorId: 'factor-12345678',
          factorFingerprint: await factorFingerprint(encryptedSecret),
          expiresAt: new Date(now.getTime() + 60_000),
          consumedAt: null,
        }] : options.grant ? [options.grant] : [], rowCount: options.grant === null ? 0 : 1 }
      }
      if (sql.startsWith('UPDATE public.auth_mfa_pending_restart_grants SET consumed_at')) {
        return { rows: [{ grantId: 'grant-12345678' }], rowCount: options.consumedRowCount ?? 1 }
      }
      if (sql.startsWith('DELETE FROM public."twoFactor"')) {
        return { rows: [{ id: 'factor-12345678' }], rowCount: options.factorDeleteRowCount ?? 1 }
      }
      if (sql.startsWith('UPDATE public."user" SET mfa_enrollment_key_hash')) {
        return { rows: [{ id: userId }], rowCount: options.reservationRowCount ?? 1 }
      }
      if (sql.startsWith('INSERT INTO public.auth_007_mfa_publication_journal')) {
        return { rows: [{ eventId: params[1] as string }], rowCount: options.auditRowCount ?? 1 }
      }
      return { rows: [], rowCount: 0 }
    }),
    release: vi.fn(),
  }
  const pool = { connect: vi.fn(async () => client) } as unknown as Pool
  return { pool, client, calls }
}

describe('PostgreSQL pending MFA restart grants', () => {
  it('issues a five-minute grant bound to the active session and encrypted factor fingerprint', async () => {
    const { pool, client, calls } = makePool()
    const result = await issueMfaPendingRestartGrantPostgres(pool, {
      userId, sessionId, grantHash: 'b'.repeat(64), now,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
    })
    expect(result).toBe('ISSUED')
    const insert = calls.find(call => call.sql.startsWith('INSERT INTO public.auth_mfa_pending_restart_grants'))
    expect(insert?.params[1]).toBe(userId)
    expect(insert?.params[2]).toBe(sessionId)
    expect(insert?.params[3]).toBe('factor-12345678')
    expect(insert?.params[4]).toBe(await factorFingerprint(encryptedSecret))
    expect(insert?.params[5]).toBe('b'.repeat(64))
    const sessionCheck = calls.find(call => call.sql.includes('SELECT id FROM public."session"'))
    expect(sessionCheck?.sql).toContain('user_id = $2 AND expires_at > $3')
    expect(JSON.stringify(insert?.params)).not.toContain(encryptedSecret)
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('rejects verified factors, missing sessions, and non-active subjects', async () => {
    const verified = makePool({ factor: { id: 'factor-12345678', secret: encryptedSecret, verified: true } })
    expect(await issueMfaPendingRestartGrantPostgres(verified.pool, {
      userId, sessionId, grantHash: 'c'.repeat(64), now, expiresAt: new Date(now.getTime() + 60_000),
    })).toBe('NO_PENDING_FACTOR')

    const noSession = makePool({ session: null })
    expect(await issueMfaPendingRestartGrantPostgres(noSession.pool, {
      userId, sessionId, grantHash: 'd'.repeat(64), now, expiresAt: new Date(now.getTime() + 60_000),
    })).toBe('SESSION_INVALID')

    const inactive = makePool({ user: {
      accountState: 'SUSPENDED', twoFactorEnabled: false, enrollmentKeyHash: 'a'.repeat(64),
    } })
    expect(await issueMfaPendingRestartGrantPostgres(inactive.pool, {
      userId, sessionId, grantHash: 'e'.repeat(64), now, expiresAt: new Date(now.getTime() + 60_000),
    })).toBe('NO_PENDING_FACTOR')

    const cooldown = makePool({ consumedGrant: true })
    expect(await issueMfaPendingRestartGrantPostgres(cooldown.pool, {
      userId, sessionId, grantHash: '9'.repeat(64), now, expiresAt: new Date(now.getTime() + 60_000),
    })).toBe('RESTART_IN_PROGRESS')
    expect(cooldown.calls.some(call => call.sql.startsWith('INSERT INTO public.auth_mfa_pending_restart_grants'))).toBe(false)
  })

  it('consumes once only when user, session, pending factor and encrypted fingerprint still match', async () => {
    const { pool, calls } = makePool()
    expect(await consumeMfaPendingRestartGrantPostgres(pool, {
      userId, sessionId, grantHash: 'f'.repeat(64), reservationKeyHash: '9'.repeat(64), event: makeEvent('f'.repeat(64)), now,
    })).toBe(true)
    expect(calls.some(call => call.sql.startsWith('UPDATE public.auth_mfa_pending_restart_grants SET consumed_at'))).toBe(true)
    expect(calls.some(call => call.sql.startsWith('DELETE FROM public."twoFactor"'))).toBe(true)
    expect(calls.some(call => call.sql.startsWith('UPDATE public."user" SET mfa_enrollment_key_hash'))).toBe(true)
    expect(calls.some(call => call.sql.startsWith('INSERT INTO public.auth_007_mfa_publication_journal'))).toBe(true)
    expect(calls.find(call => call.sql.includes('SELECT id FROM public."session"'))?.sql).toContain('user_id = $2 AND expires_at > $3')

    const changedFactor = makePool({ grant: {
      grantId: 'grant-12345678',
      factorId: 'factor-12345678',
      factorFingerprint: '0'.repeat(64),
      expiresAt: new Date(now.getTime() + 60_000),
      consumedAt: null,
    } })
    expect(await consumeMfaPendingRestartGrantPostgres(changedFactor.pool, {
      userId, sessionId, grantHash: 'f'.repeat(64), reservationKeyHash: '9'.repeat(64), event: makeEvent('f'.repeat(64)), now,
    })).toBe(false)

    const alreadyConsumed = makePool({ grant: {
      grantId: 'grant-12345678',
      factorId: 'factor-12345678',
      factorFingerprint: await factorFingerprint(encryptedSecret),
      expiresAt: new Date(now.getTime() + 60_000),
      consumedAt: now,
    } })

    const verifiedFactor = makePool({
      factor: { id: 'factor-12345678', secret: encryptedSecret, verified: true },
    })
    expect(await consumeMfaPendingRestartGrantPostgres(verifiedFactor.pool, {
      userId, sessionId, grantHash: 'f'.repeat(64), reservationKeyHash: '9'.repeat(64), event: makeEvent('f'.repeat(64)), now,
    })).toBe(false)
    expect(verifiedFactor.calls.some(call => call.sql.startsWith('DELETE FROM public."twoFactor"'))).toBe(false)
    expect(await consumeMfaPendingRestartGrantPostgres(alreadyConsumed.pool, {
      userId, sessionId, grantHash: 'f'.repeat(64), reservationKeyHash: '9'.repeat(64), event: makeEvent('f'.repeat(64)), now,
    })).toBe(false)
  })

  it('rolls back grant consumption if factor replacement, reservation rotation or audit insertion is incomplete', async () => {
    const input = {
      userId,
      sessionId,
      grantHash: 'f'.repeat(64),
      reservationKeyHash: '9'.repeat(64),
      event: makeEvent('f'.repeat(64)),
      now,
    }
    for (const options of [
      { factorDeleteRowCount: 0 },
      { reservationRowCount: 0 },
      { auditRowCount: 0 },
    ]) {
      const { pool, calls } = makePool(options)
      await expect(consumeMfaPendingRestartGrantPostgres(pool, input)).rejects.toThrow()
      expect(calls.some(call => call.sql === 'ROLLBACK')).toBe(true)
      expect(calls.some(call => call.sql === 'COMMIT')).toBe(false)
    }
  })

  it('fails closed when the grant expiry or account state is invalid', async () => {
    const expired = makePool({ grant: {
      grantId: 'grant-12345678',
      factorId: 'factor-12345678',
      factorFingerprint: await factorFingerprint(encryptedSecret),
      expiresAt: new Date(now.getTime() - 1),
      consumedAt: null,
    } })
    expect(await consumeMfaPendingRestartGrantPostgres(expired.pool, {
      userId, sessionId, grantHash: 'f'.repeat(64), reservationKeyHash: '9'.repeat(64), event: makeEvent('f'.repeat(64)), now,
    })).toBe(false)
  })
})
