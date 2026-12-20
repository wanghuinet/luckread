import usernameReservationPolicy from '../../../../contracts/security/username-reservation-policy.v1.json'

const USERNAME_PATTERN = /^[A-Za-z0-9]{6,32}$/
const RESERVED_USERNAMES = new Set(usernameReservationPolicy.reservation.reservedUsernames)

export type UsernameCandidate = { display: string; normalized: string }

/** Canonicalize the ASCII-only public handle namespace used by W02. */
export function normalizeUsernameCandidate(value: string): UsernameCandidate | null {
  const display = value.trim().normalize('NFC')
  if (!USERNAME_PATTERN.test(display)) return null
  return { display, normalized: display.toLowerCase() }
}

export function normalizeUsernameForStorage(value: string): string {
  return value.trim().normalize('NFC').toLowerCase()
}

export function isReservedUsername(normalized: string): boolean {
  return RESERVED_USERNAMES.has(normalized)
}

export function isValidRegistrationUsername(value: string): boolean {
  const candidate = normalizeUsernameCandidate(value)
  return !!candidate && !isReservedUsername(candidate.normalized)
}
