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
  now: Date
}

export interface MfaPendingRestartGrantStore {
  issue(input: MfaPendingRestartGrantIssue): Promise<boolean>
  consume(input: MfaPendingRestartGrantConsume): Promise<boolean>
}
