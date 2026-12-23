import { describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'

import { AccountStateTransitionError } from '../account/account-state-transition.js'
import { activateEmailVerifiedAccountPostgres } from './email-verification-activation-postgres.js'

const verifiedAccount = {
  accountState: 'PENDING_VERIFICATION',
  accountStateVersion: 1,
  emailVerified: true,
}

function makePool(query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>) {
  const client = {
    query: vi.fn(query),
    release: vi.fn(),
  }
  return {
    pool: { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool,
    client,
  }
}

describe('activateEmailVerifiedAccountPostgres', () => {
  it('activates the account, grants verified_user and journals AUTH-013 in one transaction', async () => {
    let roleReadCount = 0
    const statements: string[] = []
    const { pool, client } = makePool(async (sql) => {
      statements.push(sql)
      if (sql === 'SELECT account_state AS "accountState", account_state_version AS "accountStateVersion", email_verified AS "emailVerified" FROM "user" WHERE id = $1 FOR UPDATE') {
        return { rows: [verifiedAccount], rowCount: 1 }
      }
      if (sql.startsWith('UPDATE "user" SET account_state')) return { rows: [], rowCount: 1 }
      if (sql.startsWith('SELECT account_state AS "accountState", email_verified AS "emailVerified"')) {
        return { rows: [{ accountState: 'ACTIVE', emailVerified: true }], rowCount: 1 }
      }
      if (sql.startsWith('SELECT id, subject_id AS "subjectId"')) {
        roleReadCount += 1
        return roleReadCount === 1
          ? { rows: [], rowCount: 0 }
          : { rows: [{
              id: 'verified-user-user-1', subjectId: 'user-1', roleId: 'verified_user',
              scopeType: 'global', scopeId: null, status: 'ACTIVE',
              validFrom: '2026-12-23T00:00:00.000Z', validUntil: null,
            }], rowCount: 1 }
      }
      if (sql.startsWith('INSERT INTO role_assignments')) return { rows: [], rowCount: 1 }
      if (sql.startsWith('INSERT INTO auth_013_publication_journal')) return { rows: [], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    })

    const result = await activateEmailVerifiedAccountPostgres(pool, 'user-1', '2026-12-23T00:00:00.000Z')

    expect(result).toMatchObject({
      activated: true,
      accountState: 'ACTIVE',
      accountStateVersion: 2,
    })
    expect(result.eventId).toEqual(expect.any(String))
    expect(result.journalId).toEqual(expect.any(String))
    expect(statements[0]).toBe('BEGIN')
    expect(statements.at(-1)).toBe('COMMIT')
    expect(statements).toContainEqual(expect.stringContaining('INSERT INTO role_assignments'))
    expect(statements).toContainEqual(expect.stringContaining('INSERT INTO auth_013_publication_journal'))
    expect(client.query).not.toHaveBeenCalledWith('ROLLBACK')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('rolls back activation when verified-user role materialization fails', async () => {
    const { pool, client } = makePool(async (sql) => {
      if (sql.includes('FOR UPDATE')) return { rows: [verifiedAccount], rowCount: 1 }
      if (sql.startsWith('UPDATE "user" SET account_state')) return { rows: [], rowCount: 1 }
      if (sql.startsWith('SELECT account_state AS "accountState", email_verified AS "emailVerified"')) {
        return { rows: [{ accountState: 'ACTIVE', emailVerified: true }], rowCount: 1 }
      }
      if (sql.startsWith('SELECT id, subject_id AS "subjectId"')) return { rows: [], rowCount: 0 }
      if (sql.startsWith('INSERT INTO role_assignments')) {
        throw Object.assign(new Error('role storage unavailable'), { code: '08006' })
      }
      return { rows: [], rowCount: 1 }
    })

    await expect(
      activateEmailVerifiedAccountPostgres(pool, 'user-1', '2026-12-23T00:00:00.000Z'),
    ).rejects.toMatchObject({ code: 'JOURNAL_PERSISTENCE_FAILED' })

    expect(client.query).toHaveBeenCalledWith('ROLLBACK')
    expect(client.query).not.toHaveBeenCalledWith('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('rejects an unverified account before attempting activation', async () => {
    const { pool, client } = makePool(async (sql) => {
      if (sql.includes('FOR UPDATE')) {
        return { rows: [{ ...verifiedAccount, emailVerified: false }], rowCount: 1 }
      }
      return { rows: [], rowCount: 1 }
    })

    await expect(
      activateEmailVerifiedAccountPostgres(pool, 'user-1', '2026-12-23T00:00:00.000Z'),
    ).rejects.toBeInstanceOf(AccountStateTransitionError)

    expect(client.query).toHaveBeenCalledWith('ROLLBACK')
    expect(client.query).not.toHaveBeenCalledWith(expect.stringContaining('UPDATE "user"'))
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('rejects invalid subject identifiers without opening a database connection', async () => {
    const connect = vi.fn()
    const pool = { connect } as unknown as Pool

    await expect(
      activateEmailVerifiedAccountPostgres(pool, '../user', '2026-12-23T00:00:00.000Z'),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })

    expect(connect).not.toHaveBeenCalled()
  })

  it('rolls back account activation and role assignment when AUTH-013 journal persistence fails', async () => {
    let roleReadCount = 0
    const statements: string[] = []
    const { pool, client } = makePool(async (sql) => {
      statements.push(sql)
      if (sql.includes('FOR UPDATE')) return { rows: [verifiedAccount], rowCount: 1 }
      if (sql.startsWith('UPDATE "user" SET account_state')) return { rows: [], rowCount: 1 }
      if (sql.startsWith('SELECT account_state AS "accountState", email_verified AS "emailVerified"')) {
        return { rows: [{ accountState: 'ACTIVE', emailVerified: true }], rowCount: 1 }
      }
      if (sql.startsWith('SELECT id, subject_id AS "subjectId"')) {
        roleReadCount += 1
        return roleReadCount === 1
          ? { rows: [], rowCount: 0 }
          : { rows: [{
              id: 'verified-user-user-1', subjectId: 'user-1', roleId: 'verified_user',
              scopeType: 'global', scopeId: null, status: 'ACTIVE',
              validFrom: '2026-12-23T00:00:00.000Z', validUntil: null,
            }], rowCount: 1 }
      }
      if (sql.startsWith('INSERT INTO role_assignments')) return { rows: [], rowCount: 1 }
      if (sql.startsWith('INSERT INTO auth_013_publication_journal')) {
        throw Object.assign(new Error('journal storage unavailable'), { code: '08006' })
      }
      return { rows: [], rowCount: 1 }
    })

    await expect(
      activateEmailVerifiedAccountPostgres(pool, 'user-1', '2026-12-23T00:00:00.000Z'),
    ).rejects.toMatchObject({ code: 'JOURNAL_PERSISTENCE_FAILED' })

    expect(statements.some(sql => sql.startsWith('UPDATE "user" SET account_state'))).toBe(true)
    expect(statements.some(sql => sql.startsWith('INSERT INTO role_assignments'))).toBe(true)
    expect(client.query).toHaveBeenCalledWith('ROLLBACK')
    expect(client.query).not.toHaveBeenCalledWith('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

})
