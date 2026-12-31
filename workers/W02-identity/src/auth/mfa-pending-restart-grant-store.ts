import type { MfaAuditEvent } from './mfa-audit-events.js'

export type MfaPendingRestartGrantIssue = {
  userId: string
  sessionId: string
  grantHash: string
  now: Date
  expiresAt: Date
}

export type MfaPendingRestartGrantConsume = {
  userId: string
  sessionId: string
  grantHash: string
  reservationKeyHash: string
  event: MfaAuditEvent
  now: Date
}

export type MfaPendingRestartGrantIssueResult = 'ISSUED' | 'NO_PENDING_FACTOR' | 'RESTART_IN_PROGRESS' | 'SESSION_INVALID'

export interface MfaPendingRestartGrantStore {
  issue(input: MfaPendingRestartGrantIssue): Promise<MfaPendingRestartGrantIssueResult>
  consume(input: MfaPendingRestartGrantConsume): Promise<boolean>
}
