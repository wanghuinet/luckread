import { describe, expect, it } from 'vitest'
import { verifySumsubWebhookDigest } from './sumsub-webhook-signature.js'

async function digest(body: string, secret: string, hash: 'SHA-256' | 'SHA-512' | 'SHA-1'): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash }, false, ['sign'])
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('')
}

describe('Sumsub raw webhook digest verification', () => {
  const body = '{"type":"applicantReviewed","reviewResult":{"reviewAnswer":"GREEN"}}'
  const secret = 'sumsub-webhook-secret'

  it('accepts a valid SHA-256 digest over exact raw bytes', async () => {
    const signature = await digest(body, secret, 'SHA-256')
    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body).buffer, signature, 'HMAC_SHA256_HEX', secret)).toBe(true)
  })

  it('accepts a valid SHA-512 digest', async () => {
    const signature = await digest(body, secret, 'SHA-512')
    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body).buffer, signature, 'HMAC_SHA512_HEX', secret)).toBe(true)
  })

  it('supports legacy SHA-1 only when explicitly selected', async () => {
    const signature = await digest(body, secret, 'SHA-1')
    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body).buffer, signature, 'HMAC_SHA1_HEX', secret)).toBe(true)
    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body).buffer, signature, null, secret)).toBe(false)
  })

  it('rejects a missing digest algorithm rather than guessing the provider configuration', async () => {\n    const signature = await digest(body, secret, 'SHA-256')\n    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body).buffer, signature, null, secret)).toBe(false)\n  })

  it('rejects tampering, malformed digest, unsupported algorithms and missing secret', async () => {
    const signature = await digest(body, secret, 'SHA-256')
    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body + ' ').buffer, signature, 'HMAC_SHA256_HEX', secret)).toBe(false)
    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body).buffer, 'not-a-digest', 'HMAC_SHA256_HEX', secret)).toBe(false)
    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body).buffer, signature, 'MD5', secret)).toBe(false)
    expect(await verifySumsubWebhookDigest(new TextEncoder().encode(body).buffer, signature, 'HMAC_SHA256_HEX', '')).toBe(false)
  })
})
