const PUBLIC_ERROR_CODE = /^[A-Z0-9_.-]{1,80}$/

/** Read stable codes from RFC 9457 Problem Details and legacy W01 error envelopes. */
export function readRegistrationErrorCode(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 'UNKNOWN'
  const candidates = [payload.code, payload.error?.code, payload.errorCode]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && PUBLIC_ERROR_CODE.test(candidate)) return candidate
  }
  return 'UNKNOWN'
}
