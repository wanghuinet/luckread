import type { Pool } from 'pg'

export type RegistrationConsentInput = {
  consentRecordId: string
  userId: string
  policyVersion: string
  retentionUntil: string
  sourceAuthority: string
}

export class RegistrationConsentStoreError extends Error {
  constructor(readonly code: 'INVALID_INPUT' | 'CONFLICT' | 'UNAVAILABLE', message: string) {
    super(message)
    this.name = 'RegistrationConsentStoreError'
  }
}

function validateInput(input: RegistrationConsentInput): void {
  if (
    !input ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.consentRecordId) ||
    typeof input.userId !== 'string' || input.userId.length < 1 || input.userId.length > 128 ||
    typeof input.policyVersion !== 'string' || input.policyVersion.trim().length < 1 || input.policyVersion.length > 128 ||
    typeof input.retentionUntil !== 'string' || !Number.isFinite(Date.parse(input.retentionUntil)) ||
    typeof input.sourceAuthority !== 'string' || input.sourceAuthority.trim().length < 1 || input.sourceAuthority.length > 512
  ) {
    throw new RegistrationConsentStoreError('INVALID_INPUT', 'invalid registration consent input')
  }
}

/**
 * Persists only the W02-admitted registration consent evidence. Policy
 * admission and retention calculation must happen before this writer is
 * called; client-provided retention metadata is never accepted by the route.
 */
export function createPostgresRegistrationConsentWriter(pool: Pool) {
  return {
    async commit(input: RegistrationConsentInput): Promise<void> {
      validateInput(input)
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query("SET LOCAL statement_timeout = '5000ms'")
        await client.query(
          `INSERT INTO consents (
            id, actor_subject_id, owner_subject_id, resource_id, resource_type,
            purpose, state, policy_version, legal_basis, retention_class,
            retention_until, source_authority
          ) VALUES ($1, $2, $2, $2, 'User', 'ACCOUNT_REGISTRATION', 'GRANTED',
            $3, 'CONSENT', 'LEGAL_AUDIT', $4::timestamptz, $5)
          ON CONFLICT (id) DO NOTHING`,
          [input.consentRecordId, input.userId, input.policyVersion, input.retentionUntil, input.sourceAuthority],
        )
        const result = await client.query<{
          actorSubjectId: string
          ownerSubjectId: string
          resourceId: string
          resourceType: string
          purpose: string
          state: string
          policyVersion: string
          legalBasis: string
          retentionClass: string
          retentionUntil: string
          sourceAuthority: string
        }>(
          `SELECT actor_subject_id AS "actorSubjectId",
             owner_subject_id AS "ownerSubjectId",
             resource_id AS "resourceId", resource_type AS "resourceType",
             purpose, state, policy_version AS "policyVersion", legal_basis AS "legalBasis",
             retention_class AS "retentionClass",
             to_char(retention_until AT TIME ZONE 'UTC',
               'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "retentionUntil",
             source_authority AS "sourceAuthority"
           FROM consents WHERE id = $1 FOR UPDATE`,
          [input.consentRecordId],
        )
        const row = result.rows[0]
        if (
          !row ||
          row.actorSubjectId !== input.userId ||
          row.ownerSubjectId !== input.userId ||
          row.resourceId !== input.userId ||
          row.resourceType !== 'User' ||
          row.purpose !== 'ACCOUNT_REGISTRATION' ||
          row.state !== 'GRANTED' ||
          row.policyVersion !== input.policyVersion ||
          row.legalBasis !== 'CONSENT' ||
          row.retentionClass !== 'LEGAL_AUDIT' ||
          Date.parse(row.retentionUntil) !== Date.parse(input.retentionUntil) ||
          row.sourceAuthority !== input.sourceAuthority
        ) {
          throw new RegistrationConsentStoreError('CONFLICT', 'registration consent evidence conflicts with the existing record')
        }
        await client.query('COMMIT')
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { /* preserve the original failure */ }
        if (error instanceof RegistrationConsentStoreError) throw error
        throw new RegistrationConsentStoreError('UNAVAILABLE', 'registration consent persistence unavailable')
      } finally {
        client.release()
      }
    },
  }
}
