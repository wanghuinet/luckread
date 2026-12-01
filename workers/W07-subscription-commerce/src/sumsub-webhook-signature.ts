const ALGORITHMS = {
  HMAC_SHA256_HEX: 'SHA-256',
  HMAC_SHA512_HEX: 'SHA-512',
  HMAC_SHA1_HEX: 'SHA-1',
} as const

export type SumsubWebhookDigestAlgorithm = keyof typeof ALGORITHMS

const DIGEST_LENGTH: Record<SumsubWebhookDigestAlgorithm, number> = {
  HMAC_SHA256_HEX: 64,
  HMAC_SHA512_HEX: 128,
  HMAC_SHA1_HEX: 40,
}

function constantTimeHexEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0
}

/**
 * Verify Sumsub's digest over the exact raw webhook bytes.
 * SHA-1 is accepted only for compatibility with legacy configured webhooks;
 * new integrations should select HMAC_SHA256_HEX or HMAC_SHA512_HEX.
 */
export async function verifySumsubWebhookDigest(
  rawBody: ArrayBuffer,
  digestHeader: string | null | undefined,
  algorithmHeader: string | null | undefined,
  secret: string | null | undefined,
): Promise<boolean> {
  if (!(rawBody instanceof ArrayBuffer) || rawBody.byteLength < 1 ||
      rawBody.byteLength > 1024 * 1024 ||
      typeof secret !== 'string' || secret.length < 1 || secret.length > 4096 ||
      typeof digestHeader !== 'string' || digestHeader.length > 128) return false

  if (typeof algorithmHeader !== 'string' || algorithmHeader.trim().length === 0) return false\n  const algorithm = algorithmHeader.trim() as SumsubWebhookDigestAlgorithm
  if (!Object.hasOwn(ALGORITHMS, algorithm)) return false
  const expectedLength = DIGEST_LENGTH[algorithm]
  if (digestHeader.length !== expectedLength || !/^[0-9a-f]+$/i.test(digestHeader)) return false

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: ALGORITHMS[algorithm] },
      false,
      ['sign'],
    )
    const digest = await crypto.subtle.sign('HMAC', key, rawBody)
    const bytes = new Uint8Array(digest)
    let calculated = ''
    for (const byte of bytes) calculated += byte.toString(16).padStart(2, '0')
    return constantTimeHexEqual(calculated, digestHeader.toLowerCase())
  } catch {
    return false
  }
}
