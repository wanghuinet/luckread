import { describe, expect, it } from 'vitest'
import {
  isReservedUsername,
  isValidRegistrationUsername,
  normalizeUsernameCandidate,
  normalizeUsernameForStorage,
} from './username-policy.js'

describe('W02 canonical username policy', () => {
  it('preserves trimmed display casing and derives a lowercase canonical handle', () => {
    expect(normalizeUsernameCandidate('  Person123  ')).toEqual({
      display: 'Person123',
      normalized: 'person123',
    })
    expect(normalizeUsernameForStorage('Person123')).toBe('person123')
  })

  it('accepts only the configured ASCII alphanumeric length range', () => {
    expect(isValidRegistrationUsername('person1')).toBe(true)
    expect(isValidRegistrationUsername('a'.repeat(32))).toBe(true)
    expect(isValidRegistrationUsername('short')).toBe(false)
    expect(isValidRegistrationUsername('a'.repeat(33))).toBe(false)
    expect(isValidRegistrationUsername('person_1')).toBe(false)
    expect(isValidRegistrationUsername('pérson12')).toBe(false)
  })

  it('rejects reserved handles case-insensitively after canonicalization', () => {
    expect(isReservedUsername('support')).toBe(true)
    expect(isValidRegistrationUsername('Support')).toBe(false)
    expect(isValidRegistrationUsername('person123')).toBe(true)
  })
})
