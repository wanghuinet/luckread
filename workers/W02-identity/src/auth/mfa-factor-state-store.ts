export type MfaFactorVerificationMaterial = {
  /** Better Auth encrypted factor secret; never plaintext. */
  encryptedSecret: string
  /** PostgreSQL TIMESTAMPTZ is returned as Date; string is allowed for test fixtures. */
  lockedUntil: Date | string | null
}

/**
 * W02 MFA verification persistence port.
 * Implementations must preserve W02 account-state authority, encrypted-secret-only
 * reads, and atomic strictly increasing TOTP time-step reservation.
 */
export type MfaFactorStateStore = {
  isActiveSubject(userId: string): Promise<boolean>
  readVerificationMaterial(userId: string): Promise<MfaFactorVerificationMaterial | null>
  consumeTotpTimeStep(userId: string, timeStep: number): Promise<boolean>
}

export type MfaFactorLockoutState = 'UNLOCKED' | 'LOCKED' | 'INVALID'

/** Fail closed on malformed lockout timestamps; callers must not consume a TOTP step while locked. */
export function getMfaFactorLockoutState(
  lockedUntil: Date | string | null,
  nowMs = Date.now(),
): MfaFactorLockoutState {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) return 'INVALID'
  if (lockedUntil === null) return 'UNLOCKED'
  const lockedUntilMs = lockedUntil instanceof Date
    ? lockedUntil.getTime()
    : Date.parse(lockedUntil)
  if (!Number.isFinite(lockedUntilMs)) return 'INVALID'
  return lockedUntilMs > nowMs ? 'LOCKED' : 'UNLOCKED'
}
