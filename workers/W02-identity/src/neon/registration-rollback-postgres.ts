import type { Pool, PoolClient } from 'pg'

import {
  RegistrationRollbackStoreError,
  type RegistrationIdentity,
  type RegistrationIdentityConfirmationCommand,
  type RegistrationIdentityConfirmation,
  type RegistrationRollbackCommand,
  type RegistrationRollbackResult,
  type RegistrationRollbackStore,
} from '../auth/registration-rollback-store.js'

type RegistrationRow = {
  id: string
  email: string
  username: string | null
  accountState: string
  emailVerified: boolean
}

function normalizeIdentityConfirmation(
  command: RegistrationIdentityConfirmationCommand,
): RegistrationIdentityConfirmationCommand {
  if (
    !command ||
    typeof command.userId !== 'string' ||
    command.userId.length < 1 ||
    command.userId.length > 128 ||
    typeof command.email !== 'string' ||
    command.email.trim().length === 0 ||
    command.email.trim().length > 254
  ) {
    throw new RegistrationRollbackStoreError('INVALID_INPUT', 'invalid registration identity confirmation')
  }
  return {
    userId: command.userId,
    email: command.email.trim().toLowerCase(),
  }
}

function normalizeCommand(command: RegistrationRollbackCommand): RegistrationRollbackCommand {
  if (
    !command ||
    typeof command.userId !== 'string' ||
    command.userId.length < 1 ||
    command.userId.length > 128 ||
    typeof command.email !== 'string' ||
    command.email.trim().length === 0 ||
    typeof command.username !== 'string' ||
    command.username.trim().length === 0
  ) {
    throw new RegistrationRollbackStoreError('INVALID_INPUT', 'invalid registration rollback command')
  }
  return {
    userId: command.userId,
    email: command.email.trim().toLowerCase(),
    username: command.username.trim(),
  }
}

async function rollbackRegistration(
  client: PoolClient,
  command: RegistrationRollbackCommand,
): Promise<RegistrationRollbackResult> {
  const selected = await client.query<RegistrationRow>(
    'SELECT id, email, username, account_state AS "accountState", email_verified AS "emailVerified" ' +
      'FROM "user" WHERE id = $1 LIMIT 1 FOR UPDATE',
    [command.userId],
  )
  const row = selected.rows[0]
  if (!row) return { rolledBack: true }

  if (
    row.email !== command.email ||
    String(row.username ?? '') !== command.username ||
    row.accountState !== 'PENDING_VERIFICATION' ||
    row.emailVerified !== false
  ) {
    throw new RegistrationRollbackStoreError(
      'PRECONDITION_FAILED',
      'registration rollback precondition failed',
    )
  }

  // Lock the user row above before checking sessions. The Better Auth
  // session.user_id foreign key takes a conflicting key-share lock, preventing
  // a new session from being inserted between this check and account deletion.
  const activeSession = await client.query<{ id: string }>(
    'SELECT id FROM "session" WHERE user_id = $1 LIMIT 1',
    [command.userId],
  )
  if ((activeSession.rowCount ?? activeSession.rows.length) > 0) {
    throw new RegistrationRollbackStoreError(
      'PRECONDITION_FAILED',
      'registration rollback cannot remove an active session',
    )
  }

  await client.query('DELETE FROM role_assignments WHERE subject_id = $1', [command.userId])
  await client.query('DELETE FROM "verification" WHERE identifier = $1', [command.email])
  await client.query('DELETE FROM "account" WHERE user_id = $1', [command.userId])

  const deleted = await client.query(
    'DELETE FROM "user" WHERE id = $1 AND account_state = $2',
    [command.userId, 'PENDING_VERIFICATION'],
  )
  if (deleted.rowCount !== 1) {
    throw new RegistrationRollbackStoreError(
      'PRECONDITION_FAILED',
      'registration rollback target changed before deletion',
    )
  }

  return { rolledBack: true }
}

async function connectWithTimeout(pool: Pool, timeoutMs: number): Promise<PoolClient> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  const pending = pool.connect()
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          reject(new Error('REGISTRATION_IDENTITY_CONNECTION_TIMEOUT'))
        }, timeoutMs)
      }),
    ])
  } catch (error) {
    if (timedOut) {
      void pending.then((client) => client.release(), () => undefined)
    }
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Production Neon PostgreSQL adapter for W02 registration identity confirmation and rollback. */
export function createPostgresRegistrationRollbackStore(pool: Pool): RegistrationRollbackStore {
  return {
    async findIdentityByEmail(rawEmail): Promise<RegistrationIdentity | null> {
      const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : ''
      if (!email || email.length > 254) {
        throw new RegistrationRollbackStoreError('INVALID_INPUT', 'invalid registration identity lookup')
      }
      const client = await connectWithTimeout(pool, 5_000)
      let transactionOpen = false
      try {
        await client.query('BEGIN')
        transactionOpen = true
        await client.query("SET LOCAL statement_timeout = '5000ms'")
        const result = await client.query<RegistrationIdentity>(
          'SELECT id, email, username, account_state AS "accountState", email_verified AS "emailVerified" FROM "user" WHERE email = $1 LIMIT 1',
          [email],
        )
        await client.query('COMMIT')
        transactionOpen = false
        return result.rows[0] ?? null
      } catch (error) {
        if (transactionOpen) {
          try {
            await client.query('ROLLBACK')
          } catch {
            throw new Error('REGISTRATION_IDENTITY_LOOKUP_ROLLBACK_FAILED')
          }
        }
        throw error
      } finally {
        client.release()
      }
    },

    async confirmIdentity(rawCommand): Promise<RegistrationIdentityConfirmation> {
      const command = normalizeIdentityConfirmation(rawCommand)
      const client = await connectWithTimeout(pool, 5_000)
      let transactionOpen = false
      try {
        await client.query('BEGIN')
        transactionOpen = true
        await client.query("SET LOCAL statement_timeout = '5000ms'")
        const result = await client.query<RegistrationIdentity>(
          'SELECT id, email, username, account_state AS "accountState", email_verified AS "emailVerified" FROM "user" WHERE id = $1 OR email = $2',
          [command.userId, command.email],
        )
        await client.query('COMMIT')
        transactionOpen = false
        const identityById = result.rows.find((row) => row.id === command.userId) ?? null
        const identityByEmail = result.rows.find((row) => row.email === command.email) ?? null
        return {
          identityById,
          identityByEmail,
        }
      } catch (error) {
        if (transactionOpen) {
          try {
            await client.query('ROLLBACK')
          } catch {
            throw new Error('REGISTRATION_IDENTITY_CONFIRMATION_ROLLBACK_FAILED')
          }
        }
        throw error
      } finally {
        client.release()
      }
    },

    async rollback(rawCommand) {
      const command = normalizeCommand(rawCommand)
      const client = await connectWithTimeout(pool, 5_000)
      let transactionOpen = false

      try {
        await client.query('BEGIN')
        transactionOpen = true
        await client.query("SET LOCAL statement_timeout = '5000ms'")

        const result = await rollbackRegistration(client, command)

        await client.query('COMMIT')
        transactionOpen = false
        return result
      } catch (error) {
        if (transactionOpen) {
          try {
            await client.query('ROLLBACK')
          } catch {
            throw new Error('REGISTRATION_ROLLBACK_TRANSACTION_ROLLBACK_FAILED')
          }
        }
        if (error instanceof RegistrationRollbackStoreError) throw error
        throw new Error('REGISTRATION_ROLLBACK_FAILED')
      } finally {
        client.release()
      }
    },
  }
}
