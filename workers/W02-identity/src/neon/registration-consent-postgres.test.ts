import { describe, expect, it, vi } from 'vitest'
import { createPostgresRegistrationConsentWriter, RegistrationConsentStoreError } from './registration-consent-postgres.js'

const input = {
  consentRecordId: '00000000-0000-4000-8000-000000000001',
  userId: 'user-1',
  policyVersion: 'privacy-v1',
  retentionUntil: '2030-01-01T00:00:00.000Z',
  sourceAuthority: 'PRIV-004',
}

describe('W02 registration consent writer', () => {
  it('rejects invalid evidence before opening a database connection', async () => {
    const connect = vi.fn()
    const writer = createPostgresRegistrationConsentWriter({ connect } as never)
    await expect(writer.commit({ ...input, retentionUntil: 'not-a-date' }))
      .rejects.toBeInstanceOf(RegistrationConsentStoreError)
    expect(connect).not.toHaveBeenCalled()
  })

  it('writes and then verifies the immutable registration consent binding', async () => {
    const statements: string[] = []
    const client = {
      query: vi.fn(async (sql: string) => {
        statements.push(sql)
        if (sql.includes('SELECT actor_subject_id')) {
          return { rows: [{
            actorSubjectId: 'user-1',
            ownerSubjectId: 'user-1',
            resourceId: 'user-1',
            resourceType: 'User',
            purpose: 'ACCOUNT_REGISTRATION',
            state: 'GRANTED',
            policyVersion: 'privacy-v1',
            legalBasis: 'CONSENT',
            retentionClass: 'LEGAL_AUDIT',
            retentionUntil: '2030-01-01T00:00:00.000Z',
            sourceAuthority: 'PRIV-004',
          }], rowCount: 1 }
        }
        return { rows: [], rowCount: 1 }
      }),
      release: vi.fn(),
    }
    const writer = createPostgresRegistrationConsentWriter({
      connect: vi.fn(async () => client),
    } as never)
    await expect(writer.commit(input)).resolves.toBeUndefined()
    expect(statements[2]).toContain("ON CONFLICT (id) DO NOTHING")
    expect(statements[3]).toContain('FOR UPDATE')
    expect(statements.at(-1)).toBe('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('fails closed when an existing consent id is bound to another identity or policy', async () => {
    const client = {
      query: vi.fn(async (sql: string) => sql.includes('SELECT actor_subject_id')
        ? { rows: [{
            actorSubjectId: 'different-user',
            ownerSubjectId: 'different-user',
            resourceId: 'different-user',
            resourceType: 'User',
            purpose: 'ACCOUNT_REGISTRATION',
            state: 'GRANTED',
            policyVersion: 'privacy-v1',
            legalBasis: 'CONSENT',
            retentionClass: 'LEGAL_AUDIT',
            retentionUntil: '2030-01-01T00:00:00.000Z',
            sourceAuthority: 'PRIV-004',
          }], rowCount: 1 }
        : { rows: [], rowCount: 1 }),
      release: vi.fn(),
    }
    const writer = createPostgresRegistrationConsentWriter({
      connect: vi.fn(async () => client),
    } as never)
    await expect(writer.commit(input)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(client.query).toHaveBeenCalledWith('ROLLBACK')
    expect(client.release).toHaveBeenCalledOnce()
  })
})
