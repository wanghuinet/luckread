export interface VerificationEmailExceptionDiagnostic {
  event: 'auth.email_verification.request_exception'
  diagnosticCode: 'AUTH_EMAIL_VERIFICATION_REQUEST_EXCEPTION'
  errorName: string
  failureCode?: string
}

/**
 * Build a bounded diagnostic record for unexpected verification-email failures.
 * Never copy arbitrary error messages, request data, recipients, URLs, or secrets.
 */
export function createVerificationEmailExceptionDiagnostic(
  error: unknown,
): VerificationEmailExceptionDiagnostic {
  const record = error && typeof error === 'object'
    ? error as { name?: unknown; code?: unknown; message?: unknown }
    : {}
  const errorName = typeof record.name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(record.name)
    ? record.name
    : 'UNKNOWN'
  const failureCode = [record.code, record.message].find((value): value is string =>
    typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,79}$/.test(value),
  )

  return {
    event: 'auth.email_verification.request_exception',
    diagnosticCode: 'AUTH_EMAIL_VERIFICATION_REQUEST_EXCEPTION',
    errorName,
    ...(failureCode ? { failureCode } : {}),
  }
}
