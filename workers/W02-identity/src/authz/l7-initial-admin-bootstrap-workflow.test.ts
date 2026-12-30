import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  L7BootstrapWorkflowIdentityError,
  verifyL7InitialAdminWorkflowIdentity,
} from './l7-initial-admin-bootstrap-workflow.js'

const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

const issueToken = async (
  privateKey: CryptoKey,
  overrides: Record<string, unknown> = {},
): Promise<string> => {
  const now = Math.floor(Date.now() / 1000)
  const header = encode({ alg: 'RS256', typ: 'JWT', kid: 'test-key-1' })
  const claims = encode({
    iss: 'https://token.actions.githubusercontent.com',
    aud: 'luckread-w02-l7-bootstrap',
    iat: now,
    nbf: now,
    exp: now + 300,
    repository: 'wanghuinet/luckread',
    repository_owner: 'wanghuinet',
    actor: 'wanghuinet',
    ref: 'refs/heads/main',
    ref_type: 'branch',
    event_name: 'workflow_dispatch',
    workflow_ref: 'wanghuinet/luckread/.github/workflows/l7-initial-admin-bootstrap.yml@refs/heads/main',
    environment: 'l7-initial-admin-bootstrap',
    ref_protected: 'true',
    run_id: '52803300123',
    ...overrides,
  })
  const signingInput = header + '.' + claims
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(signingInput),
  )
  return signingInput + '.' + Buffer.from(signature).toString('base64url')
}

describe('fixed-target L7 bootstrap GitHub OIDC verifier', () => {
  afterEach(() => vi.restoreAllMocks())

  it('accepts only a cryptographically valid owner-dispatched protected-main workflow token', async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )
    const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
    const jwk = { ...publicJwk, kid: 'test-key-1' }
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch
    const token = await issueToken(pair.privateKey)

    await expect(verifyL7InitialAdminWorkflowIdentity(token, new Date(), fetcher)).resolves.toEqual({
      runId: '52803300123',
      actor: 'wanghuinet',
    })
    expect(fetcher).toHaveBeenCalledOnce()
    expect(fetcher).toHaveBeenCalledWith(
      'https://token.actions.githubusercontent.com/.well-known/jwks',
      expect.objectContaining({ cache: 'no-store' }),
    )
  })

  it('rejects a different audience before consulting GitHub signing keys', async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )
    const fetcher = vi.fn() as unknown as typeof fetch
    const token = await issueToken(pair.privateKey, { aud: 'another-service' })

    await expect(verifyL7InitialAdminWorkflowIdentity(token, new Date(), fetcher)).rejects.toMatchObject({
      code: 'OIDC_INVALID',
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('rejects a token from another actor or a non-protected ref', async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )
    const fetcher = vi.fn() as unknown as typeof fetch
    const actorToken = await issueToken(pair.privateKey, { actor: 'someone-else' })
    const refToken = await issueToken(pair.privateKey, { ref_protected: 'false' })

    await expect(verifyL7InitialAdminWorkflowIdentity(actorToken, new Date(), fetcher)).rejects.toMatchObject({
      code: 'OIDC_FORBIDDEN',
    })
    await expect(verifyL7InitialAdminWorkflowIdentity(refToken, new Date(), fetcher)).rejects.toMatchObject({
      code: 'OIDC_FORBIDDEN',
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('rejects a token with a tampered signature', async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )
    const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      keys: [{ ...publicJwk, kid: 'test-key-1' }],
    }), { status: 200 })) as unknown as typeof fetch
    const token = await issueToken(pair.privateKey)
    const parts = token.split('.')
    const tampered = parts[0] + '.' + parts[1] + '.' + (parts[2].startsWith('A') ? 'B' : 'A') + parts[2].slice(1)

    await expect(verifyL7InitialAdminWorkflowIdentity(tampered, new Date(), fetcher)).rejects.toMatchObject({
      code: 'OIDC_INVALID',
    })
  })

  it('uses the typed workflow identity error for malformed tokens', async () => {
    await expect(verifyL7InitialAdminWorkflowIdentity('not-a-jwt')).rejects.toBeInstanceOf(
      L7BootstrapWorkflowIdentityError,
    )
  })
})
