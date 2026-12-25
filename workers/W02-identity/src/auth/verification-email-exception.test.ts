import { describe, expect, it } from 'vitest'
import { createVerificationEmailExceptionDiagnostic } from './verification-email-exception.js'

describe('verification email exception diagnostics', () => {
  it('keeps only fixed event fields, a bounded error class, and an allowlisted code', () => {
    const diagnostic = createVerificationEmailExceptionDiagnostic(
      Object.assign(new Error('reader@example.test https://luckread.test/verify?token=secret'), {
        code: 'AUTH_EMAIL_VERIFICATION_PROVIDER_FAILURE',
      }),
    )
    const serialized = JSON.stringify(diagnostic)

    expect(diagnostic).toEqual({
      event: 'auth.email_verification.request_exception',
      diagnosticCode: 'AUTH_EMAIL_VERIFICATION_REQUEST_EXCEPTION',
      errorName: 'Error',
      failureCode: 'AUTH_EMAIL_VERIFICATION_PROVIDER_FAILURE',
    })
    expect(serialized).not.toContain('reader@example.test')
    expect(serialized).not.toContain('https://luckread.test')
    expect(serialized).not.toContain('token=secret')
  })

  it('rejects arbitrary error names and non-code messages rather than leaking them', () => {
    const diagnostic = createVerificationEmailExceptionDiagnostic({
      name: 'reader@example.test',
      code: 'provider failed for reader@example.test',
      message: 'RESEND_API_KEY=secret-token',
    })

    expect(diagnostic).toEqual({
      event: 'auth.email_verification.request_exception',
      diagnosticCode: 'AUTH_EMAIL_VERIFICATION_REQUEST_EXCEPTION',
      errorName: 'UNKNOWN',
    })
    expect(JSON.stringify(diagnostic)).not.toContain('reader@example.test')
    expect(JSON.stringify(diagnostic)).not.toContain('secret-token')
  })

  it('handles non-object thrown values without exposing their contents', () => {
    expect(createVerificationEmailExceptionDiagnostic('secret recipient@example.test')).toEqual({
      event: 'auth.email_verification.request_exception',
      diagnosticCode: 'AUTH_EMAIL_VERIFICATION_REQUEST_EXCEPTION',
      errorName: 'UNKNOWN',
    })
  })
})
