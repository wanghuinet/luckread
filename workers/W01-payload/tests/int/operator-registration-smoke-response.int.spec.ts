import { describe, expect, it } from 'vitest'
import { readRegistrationErrorCode } from '../../scripts/operator-registration-smoke-response.mjs'

describe('operator registration smoke error-code parser', () => {
  it('reads RFC 9457 Problem Details code extensions', () => {
    expect(readRegistrationErrorCode({ type: 'about:blank', title: 'Conflict', status: 409, code: 'USERNAME_TAKEN' })).toBe('USERNAME_TAKEN')
  })

  it('preserves legacy W01 nested error codes', () => {
    expect(readRegistrationErrorCode({ error: { code: 'NOT_FOUND' } })).toBe('NOT_FOUND')
  })

  it('supports a root errorCode compatibility envelope', () => {
    expect(readRegistrationErrorCode({ errorCode: 'RATE_LIMITED' })).toBe('RATE_LIMITED')
  })

  it('never returns malformed or untrusted code strings', () => {
    expect(readRegistrationErrorCode({ code: 'invalid code' })).toBe('UNKNOWN')
    expect(readRegistrationErrorCode({ code: { nested: 'SERVICE_UNAVAILABLE' } })).toBe('UNKNOWN')
    expect(readRegistrationErrorCode(null)).toBe('UNKNOWN')
    expect(readRegistrationErrorCode([])).toBe('UNKNOWN')
  })
})
