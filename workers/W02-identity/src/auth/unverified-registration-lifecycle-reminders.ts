import type { Pool, PoolClient } from 'pg'

import { resolveGlobalLayerPostgres } from '../neon/role-assignment-postgres.js'
import {
  claimDueUnverifiedRegistrationLifecycleActionsPostgres,
  completeClaimedUnverifiedRegistrationLifecycleActionPostgres,
  failClaimedUnverifiedRegistrationLifecycleActionPostgres,
  retryClaimedUnverifiedRegistrationLifecycleActionPostgres,
  type UnverifiedRegistrationAction,
} from '../neon/unverified-registration-lifecycle-postgres.js'
import { enforceScheduledEmailVerificationSendBudget } from './email-verification-send-budget.js'
import { ResendEmailDeliveryError, sendResendEmail, type ResendEmailEnv } from './resend-email.js'
import type { IdentityProviderEnv } from './identity-provider-contract.js'

const REMINDER_KINDS = ['REMINDER_24H', 'REMINDER_3D', 'REMINDER_7D'] as const
type ReminderKind = typeof REMINDER_KINDS[number]

type ReminderEnvironment = IdentityProviderEnv & ResendEmailEnv & {
  W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED?: string
}

type ReminderCandidate = {
  id: string
  email: string
  accountState: string
  emailVerified: boolean
  createdAt: Date | string
  databaseNow: Date | string
}

export type UnverifiedRegistrationReminderSummary = {
  enabled: boolean
  claimed: number
  sent: number
  suppressed: number
  cancelled: number
  retried: number
  failed: number
}

function enabled(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true'
}

function timestamp(value: Date | string): number {
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error('REGISTRATION_LIFECYCLE_TIMESTAMP_INVALID')
  return parsed
}

function reminderWindow(kind: ReminderKind): { startMs: number; endMs: number } {
  if (kind === 'REMINDER_24H') return { startMs: 24 * 60 * 60_000, endMs: 3 * 24 * 60 * 60_000 }
  if (kind === 'REMINDER_3D') return { startMs: 3 * 24 * 60 * 60_000, endMs: 7 * 24 * 60 * 60_000 }
  return { startMs: 7 * 24 * 60 * 60_000, endMs: 30 * 24 * 60 * 60_000 }
}

function reminderCopy(kind: ReminderKind): { subject: string; text: string; html: string } {
  const stage = kind === 'REMINDER_24H' ? '24 hours' : kind === 'REMINDER_3D' ? '3 days' : '7 days'
  const subject = 'Finish setting up your LuckRead account'
  const text =
    'You created a LuckRead account ' + stage + ' ago, but your email address is not verified yet. ' +
    'To continue, visit https://luckread.com/register, enter the same email address, and request a fresh verification link. ' +
    'If you have already verified your email, you can ignore this reminder.'
  const html =
    '<p>You created a LuckRead account ' + stage + ' ago, but your email address is not verified yet.</p>' +
    '<p>To continue, <a href="https://luckread.com/register">visit LuckRead registration</a>, enter the same email address, and request a fresh verification link.</p>' +
    '<p>If you have already verified your email, you can ignore this reminder.</p>'
  return { subject, text, html }
}

async function idempotencyKey(actionId: string, email: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const normalizedEmail = email.trim().toLowerCase()
  const digest = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode('registration-reminder-idempotency:v1:' + normalizedEmail),
  ))
  const emailFingerprint = Array.from(digest, (value) => value.toString(16).padStart(2, '0')).join('')
  return 'luckread-registration-reminder/' + actionId + '/' + emailFingerprint
}

function retryDelaySeconds(attemptCount: number): number {
  // Twelve attempts stay comfortably inside Resend's 24-hour idempotency window.
  return Math.min(60 * 60, 60 * (2 ** Math.min(6, Math.max(0, attemptCount - 1))))
}

function safeFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  return /^[A-Z0-9_.-]{1,80}$/.test(message) ? message : 'REGISTRATION_REMINDER_DELIVERY_FAILED'
}

async function completeAction(pool: Pool, action: UnverifiedRegistrationAction): Promise<boolean> {
  return completeClaimedUnverifiedRegistrationLifecycleActionPostgres(pool, {
    actionId: action.actionId,
    claimToken: action.claimToken,
    claimGeneration: action.claimGeneration,
  })
}

async function retryAction(
  pool: Pool,
  action: UnverifiedRegistrationAction,
  errorCode: string,
  delaySeconds = retryDelaySeconds(action.attemptCount),
): Promise<boolean> {
  return retryClaimedUnverifiedRegistrationLifecycleActionPostgres(pool, {
    actionId: action.actionId,
    claimToken: action.claimToken,
    claimGeneration: action.claimGeneration,
    delaySeconds,
    errorCode,
  })
}

/**
 * Delivers due reminders through the existing Resend sender and the existing
 * recipient-scoped W02 rate/durable budget. The canonical user row is locked
 * while eligibility is rechecked and the external send is performed, so a
 * concurrent verification/activation cannot be overtaken by a reminder.
 */
export async function runUnverifiedRegistrationReminderDispatch(
  pool: Pool,
  env: ReminderEnvironment,
): Promise<UnverifiedRegistrationReminderSummary> {
  if (!enabled(env.W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED)) {
    return { enabled: false, claimed: 0, sent: 0, suppressed: 0, cancelled: 0, retried: 0, failed: 0 }
  }

  const actions = await claimDueUnverifiedRegistrationLifecycleActionsPostgres(pool, {
    limit: 10,
    leaseSeconds: 300,
    actionKinds: REMINDER_KINDS,
  })
  const summary: UnverifiedRegistrationReminderSummary = {
    enabled: true, claimed: actions.length, sent: 0, suppressed: 0, cancelled: 0, retried: 0, failed: 0,
  }

  for (const action of actions) {
    if (!action.userId || !REMINDER_KINDS.includes(action.actionKind as ReminderKind)) {
      const completed = await completeAction(pool, action)
      if (completed) summary.cancelled += 1
      continue
    }

    let client: PoolClient | null = null
    let transactionOpen = false
    try {
      client = await pool.connect()
      await client.query('BEGIN')
      transactionOpen = true
      const result = await client.query<ReminderCandidate>(
        'SELECT id, email, account_state AS "accountState", email_verified AS "emailVerified", ' +
          'created_at AS "createdAt", clock_timestamp() AS "databaseNow" ' +
          'FROM public."user" WHERE id = $1 FOR UPDATE',
        [action.userId],
      )
      const candidate = result.rows[0]
      if (!candidate) {
        await client.query('COMMIT')
        transactionOpen = false
        if (await completeAction(pool, action)) summary.cancelled += 1
        continue
      }

      const nowMs = timestamp(candidate.databaseNow)
      const createdAtMs = timestamp(candidate.createdAt)
      const ageMs = nowMs - createdAtMs
      const window = reminderWindow(action.actionKind as ReminderKind)
      if (candidate.accountState !== 'PENDING_VERIFICATION' || candidate.emailVerified !== false) {
        await client.query(
          'UPDATE public.auth_unverified_registration_lifecycle_actions ' +
            'SET status = \'CANCELLED\', cancelled_at = clock_timestamp(), updated_at = clock_timestamp(), ' +
            'claim_token = NULL, lease_expires_at = NULL ' +
            'WHERE user_id = $1 AND status IN (\'SCHEDULED\', \'CLAIMED\')',
          [action.userId],
        )
        await client.query('COMMIT')
        transactionOpen = false
        summary.cancelled += 1
        continue
      }

      // A late earlier reminder is completed without suppressing later reminder
      // windows. The 30-day expiry action remains owned by the separate cleanup phase.
      if (ageMs < window.startMs || ageMs >= window.endMs || ageMs >= 30 * 24 * 60 * 60_000) {
        await client.query('COMMIT')
        transactionOpen = false
        if (await completeAction(pool, action)) summary.cancelled += 1
        else summary.failed += 1
        continue
      }

      const layer = await resolveGlobalLayerPostgres(
        client,
        candidate.id,
        candidate.accountState,
        new Date(nowMs).toISOString(),
      )
      if (layer.decision !== 'ALLOW' || (layer.layer !== 'L0' && layer.layer !== 'L1')) {
        await client.query(
          'UPDATE public.auth_unverified_registration_lifecycle_actions ' +
            'SET status = \'CANCELLED\', cancelled_at = clock_timestamp(), updated_at = clock_timestamp(), ' +
            'claim_token = NULL, lease_expires_at = NULL ' +
            'WHERE user_id = $1 AND status IN (\'SCHEDULED\', \'CLAIMED\')',
          [action.userId],
        )
        await client.query('COMMIT')
        transactionOpen = false
        summary.cancelled += 1
        continue
      }

      const recipient = candidate.email.trim().toLowerCase()
      const budget = await enforceScheduledEmailVerificationSendBudget(recipient, env, pool)
      if (!budget.applicable || !budget.allowed) {
        await client.query('ROLLBACK')
        transactionOpen = false
        if (await retryAction(pool, action, 'REGISTRATION_REMINDER_BUDGET_SUPPRESSED', 60 * 60)) {
          summary.suppressed += 1
        } else {
          summary.failed += 1
        }
        continue
      }

      const copy = reminderCopy(action.actionKind as ReminderKind)
      await sendResendEmail(env, {
        purpose: 'registration_reminder',
        to: recipient,
        ...copy,
        idempotencyKey: await idempotencyKey(action.actionId, recipient, env.REGISTRATION_FINGERPRINT_KEY_K1 ?? ''),
      })
      await client.query('COMMIT')
      transactionOpen = false

      if (await completeAction(pool, action)) summary.sent += 1
      else summary.failed += 1
    } catch (error) {
      if (transactionOpen && client) {
        try { await client.query('ROLLBACK') } catch { /* transaction cleanup is best-effort */ }
        transactionOpen = false
      }
      try {
        const errorCode = safeFailureCode(error)
        if (error instanceof ResendEmailDeliveryError && !error.retryable) {
          await failClaimedUnverifiedRegistrationLifecycleActionPostgres(pool, {
            actionId: action.actionId,
            claimToken: action.claimToken,
            claimGeneration: action.claimGeneration,
            errorCode,
          })
          summary.failed += 1
        } else if (await retryAction(pool, action, errorCode)) {
          summary.retried += 1
        } else {
          summary.failed += 1
        }
      } catch {
        summary.failed += 1
      }
      console.error(JSON.stringify({
        event: 'auth.registration.reminder.delivery_failed',
        code: safeFailureCode(error),
        actionKind: action.actionKind,
      }))
    } finally {
      client?.release()
    }
  }

  console.info(JSON.stringify({
    event: 'auth.registration.reminder.dispatch',
    claimed: summary.claimed,
    sent: summary.sent,
    suppressed: summary.suppressed,
    cancelled: summary.cancelled,
    retried: summary.retried,
    failed: summary.failed,
  }))
  return summary
}
