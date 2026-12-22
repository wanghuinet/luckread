import fs from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { evaluateRegistrationIngressGate } from '../../src/auth/registration-ingress-gate'

const operatorToken = 'luckread-internal-registration-test-token-k1-2026'

describe('registration ingress gate', () => {
  it('fails closed when the production mode is absent or disabled', () => {
    expect(evaluateRegistrationIngressGate({})).toEqual({
      allowed: false,
      status: 404,
      code: 'NOT_FOUND',
    })
    expect(evaluateRegistrationIngressGate({ mode: 'disabled' })).toEqual({
      allowed: false,
      status: 404,
      code: 'NOT_FOUND',
    })
  })

  it('allows internal manual testing only with the configured operator token', () => {
    expect(evaluateRegistrationIngressGate({
      mode: 'internal',
      expectedToken: operatorToken,
      suppliedToken: operatorToken,
    })).toEqual({ allowed: true, mode: 'internal' })
  })

  it('does not reveal the internal route for a missing or incorrect token', () => {
    for (const suppliedToken of [undefined, null, '', 'wrong-token']) {
      expect(evaluateRegistrationIngressGate({
        mode: 'internal',
        expectedToken: operatorToken,
        suppliedToken,
      })).toEqual({ allowed: false, status: 404, code: 'NOT_FOUND' })
    }
  })

  it('fails closed when internal mode has no sufficiently strong configured secret', () => {
    for (const expectedToken of [undefined, '', 'too-short']) {
      expect(evaluateRegistrationIngressGate({
        mode: 'internal',
        expectedToken,
        suppliedToken: operatorToken,
      })).toEqual({ allowed: false, status: 503, code: 'SERVICE_UNAVAILABLE' })
    }
  })

  it('allows public mode only when the deploy explicitly selects it', () => {
    expect(evaluateRegistrationIngressGate({ mode: 'public' })).toEqual({
      allowed: true,
      mode: 'public',
    })
  })

  it('fails closed for unknown ingress modes', () => {
    expect(evaluateRegistrationIngressGate({ mode: 'testing' })).toEqual({
      allowed: false,
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    })
  })

  it('protects both registration creation and verification resend routes with the same ingress gate', () => {
    const registrationRoute = fs.readFileSync(resolve(process.cwd(), 'src/app/auth/register/route.ts'), 'utf8')
    const resendRoute = fs.readFileSync(resolve(process.cwd(), 'src/app/api/v1/auth/verification/send/route.ts'), 'utf8')
    for (const source of [registrationRoute, resendRoute]) {
      expect(source).toContain('evaluateRegistrationIngressGate')
      expect(source).toContain("request.headers.get('x-luckread-internal-registration-token')")
      expect(source).toContain('if (ingress.allowed === false)')
    }
    expect(resendRoute).toContain("upstreamHeaders.delete('x-luckread-internal-registration-token')")
    expect(resendRoute.indexOf("upstreamHeaders.delete('x-luckread-internal-registration-token')")).toBeLessThan(resendRoute.indexOf('proxyBetterAuth('))
    expect(registrationRoute.indexOf('if (ingress.allowed === false)')).toBeLessThan(registrationRoute.indexOf("enforceAuthRateLimit(request, 'AUTH_REGISTER_LIMITER'"))
    expect(resendRoute.indexOf('if (ingress.allowed === false)')).toBeLessThan(resendRoute.indexOf("enforceAuthRateLimit(request, 'AUTH_REGISTER_LIMITER'"))
  })

  it('keeps the production W01 Wrangler config in internal-only registration mode', () => {
    const config = JSON.parse(fs.readFileSync(resolve(process.cwd(), 'wrangler.neon.jsonc'), 'utf8'))
    expect(config.vars.REGISTRATION_INGRESS_MODE).toBe('internal')
  })
})
