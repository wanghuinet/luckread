import {
  changeWalletAccountStatus,
  type WalletAccountStatusChangeInput,
  type WalletAccountStatusChangeResult,
} from './ledger-posting-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type WalletStatusAuditActor = Readonly<{
  userId: string
  layer: string
}>

export type WalletStatusAuditRuntimeEnv = Readonly<{
  W06_GOVERNANCE?: Fetcher
}>

export type WalletAccountStatusRuntimeResult = Readonly<{
  auditEventId: string
  statusChange: WalletAccountStatusChangeResult
}>

const validActor = (actor: WalletStatusAuditActor): boolean =>
  typeof actor.userId === 'string' && actor.userId.length > 0 &&
  actor.userId.length <= 256 && !/[\u0000-\u001f\u007f]/.test(actor.userId) &&
  /^L[1-8]$/.test(actor.layer)

async function deterministicAuditEventId(actorId: string, accountId: string, idempotencyKey: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([actorId, accountId, idempotencyKey])),
  )
  const hex = [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('')
  return 'evt_wallet_status_' + hex
}

/**
 * W07 first obtains W06's durable immutable audit receipt, then performs the
 * versioned wallet-state CAS. Reusing the same actor/idempotency key makes a
 * retry recover the same W06 event even if the W07 database write previously
 * failed after the audit commit.
 */
export async function changeWalletAccountStatusWithAudit(
  env: WalletStatusAuditRuntimeEnv,
  pool: W07WebhookPostgresPool,
  actor: WalletStatusAuditActor,
  input: Omit<WalletAccountStatusChangeInput, 'auditReference'>,
  idempotencyKey: string,
): Promise<WalletAccountStatusRuntimeResult> {
  if (!validActor(actor) || !/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
    throw new TypeError('WALLET_ACCOUNT_STATUS_AUDIT_CONTEXT_INVALID')
  }
  const w06 = env.W06_GOVERNANCE
  if (!w06) throw new Error('W06_WALLET_STATUS_AUDIT_UNAVAILABLE')

  const eventId = await deterministicAuditEventId(actor.userId, input.accountId, idempotencyKey)
  const correlationId = 'corr_' + eventId.slice('evt_wallet_status_'.length, 'evt_wallet_status_'.length + 32)
  const requestId = 'req_' + crypto.randomUUID().replaceAll('-', '')
  let response: Response
  try {
    response = await w06.fetch(new Request(
      'https://luckread-w06.internal/internal/audit-events/wallet-account-status',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-LuckRead-Caller': 'W07',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Principal-User-Id': actor.userId,
          'X-LuckRead-Principal-Layer': actor.layer,
          'X-LuckRead-Correlation-Id': correlationId,
          'X-LuckRead-Request-Id': requestId,
        },
        body: JSON.stringify({
          eventId,
          accountId: input.accountId,
          expectedStatus: input.expectedStatus,
          expectedVersion: input.expectedVersion,
          nextStatus: input.nextStatus,
          reasonCode: input.reasonCode,
        }),
      },
    ))
  } catch {
    throw new Error('W06_WALLET_STATUS_AUDIT_UNAVAILABLE')
  }

  const receipt: unknown = await response.json().catch(() => null)
  if ((response.status !== 200 && response.status !== 201) ||
      !receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
      (receipt as Record<string, unknown>).eventId !== eventId ||
      (receipt as Record<string, unknown>).action !== 'wallet.account_status.changed' ||
      (receipt as Record<string, unknown>).targetType !== 'WalletAccount' ||
      (receipt as Record<string, unknown>).targetId !== input.accountId ||
      typeof (receipt as Record<string, unknown>).occurredAt !== 'string' ||
      Number.isNaN(Date.parse((receipt as Record<string, unknown>).occurredAt as string))) {
    throw new Error('W06_WALLET_STATUS_AUDIT_UNCONFIRMED')
  }

  const statusChange = await changeWalletAccountStatus(pool, {
    ...input,
    auditReference: eventId,
  })
  return { auditEventId: eventId, statusChange }
}
