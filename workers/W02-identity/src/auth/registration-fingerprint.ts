const encoder = new TextEncoder()
const PREFIX = 'hmac-sha256:k1:'

export type RegistrationPayloadFingerprints = Readonly<{
  current: string
  }>

const toHex = (value: ArrayBuffer): string =>
  Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, '0')).join('')

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    )
  }
  return value
}

const constantTimeEqual = (left: string, right: string): boolean => {
  if (left.length !== right.length) return false
  let mismatch = 0
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return mismatch === 0
}

/** W02-owned copy of the existing AUTH-001 canonical HMAC wire algorithm. */
export async function createRegistrationPayloadFingerprints(
  payload: unknown,
  secret: string,
): Promise<RegistrationPayloadFingerprints> {
  if (typeof secret !== 'string' || encoder.encode(secret).byteLength < 32) {
    throw new Error('AUTH001_FINGERPRINT_SECRET_INVALID')
  }
  const canonicalJson = JSON.stringify(canonicalize(payload))
  if (typeof canonicalJson !== 'string') throw new Error('AUTH001_FINGERPRINT_PAYLOAD_INVALID')
  const hmacBytes = encoder.encode(`luckread:AUTH-001:REGISTRATION:PAYLOAD:k1\0${canonicalJson}`)
  const hmacKey = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const currentDigest = await crypto.subtle.sign('HMAC', hmacKey, hmacBytes)
  return { current: PREFIX + toHex(currentDigest) }
}

export function matchesRegistrationPayloadHash(
  stored: string,
  fingerprints: RegistrationPayloadFingerprints,
): boolean {
  if (stored.startsWith(PREFIX)) return constantTimeEqual(stored, fingerprints.current)
  return false
}
