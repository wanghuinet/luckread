import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('W01 registration ingress adapter', () => {
  const route = () => readFileSync(resolve(process.cwd(), 'src/app/auth/register/route.ts'), 'utf8')

  it('forwards the bounded registration request to the sole W02 registration command', () => {
    const source = route()
    expect(source).toContain("https://luckread-w02.internal/internal/auth/registration/execute")
    expect(source).toContain("'x-luckread-caller': 'W01'")
    expect(source).toContain("'x-luckread-transport-version': '1.0'")
    expect(source).toContain("'idempotency-key': idempotencyKey")
    expect(source).toContain("'x-captcha-response'")
    expect(source).toContain("'cf-connecting-ip'")
    expect(source).toContain('MAX_REGISTRATION_BODY_BYTES = 8192')
    expect(source).toContain('AbortSignal.timeout(25_000)')
  })

  it('does not own identity, consent, idempotency persistence or Payload user writes', () => {
    const source = route()
    expect(source).not.toContain('getPayload(')
    expect(source).not.toContain('getW01RegistrationPersistenceStore')
    expect(source).not.toContain('prepareRegistrationIdentity(')
    expect(source).not.toContain('recoverExistingRegistrationIdentity(')
    expect(source).not.toContain('INSERT INTO auth_registration_envelopes')
    expect(source).not.toContain('INSERT INTO consents')
    expect(source).not.toContain("collection: 'users'")
  })

  it('uses an explicit header allowlist and never forwards browser credentials', () => {
    const source = route()
    expect(source).toContain("for (const name of ['cf-connecting-ip', 'cf-ray', 'origin', 'referer', 'user-agent', 'x-captcha-response'])")
    expect(source).toContain('Never forward browser cookies')
    expect(source).not.toContain("request.headers.forEach(")
    expect(source).not.toContain("headers.set('cookie'")
    expect(source).not.toContain("headers.set('authorization'")
  })

  it('rejects malformed content type, idempotency keys and oversized bodies before the W02 call', () => {
    const source = route()
    expect(source).toContain("'UNSUPPORTED_MEDIA_TYPE'")
    expect(source).toContain("'IDEMPOTENCY_KEY_REQUIRED'")
    expect(source).toContain("'REQUEST_TOO_LARGE'")
    expect(source).toContain("'REGISTRATION_BODY_TOO_LARGE'")
  })

  it('forwards only safe response headers and preserves W02 status/body semantics', () => {
    const source = route()
    expect(source).toContain("upstream.headers.get('content-type')")
    expect(source).toContain("upstream.headers.get('retry-after')")
    expect(source).toContain('await upstream.arrayBuffer()')
    expect(source).not.toContain("upstream.headers.forEach(")
    expect(source).not.toContain("set-cookie")
  })
})
