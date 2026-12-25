import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('W02 registration authority', () => {
  it('sends H5 registration directly to the fixed W02 SSO ingress', () => {
    const page = read('src/app/(frontend)/register/RegisterForm.tsx')
    expect(page).toContain('https://sso.luckread.com/v1/auth/register')
    expect(page).toContain('Idempotency-Key')
    expect(page).toContain('x-captcha-response')
    expect(page).toContain('consent')
  })

  it('keeps the registration transaction and durable idempotency inside W02', () => {
    const route = read('../W02-identity/src/auth/registration-operation-route.ts')
    expect(route).toContain('handleRegistrationOperation')
    expect(route).toContain('Idempotency-Key')
    expect(route).toContain('REGISTRATION_FINGERPRINT_KEY_K1')
    expect(existsSync(resolve(process.cwd(), 'src/app/auth/register/route.ts'))).toBe(false)
    expect(existsSync(resolve(process.cwd(), 'src/app/api/v1/auth/register/route.ts'))).toBe(false)
  })

  it('does not retain an operator-only W01 registration ingress or smoke client', () => {
    expect(existsSync(resolve(process.cwd(), 'src/auth/registration-ingress-gate.ts'))).toBe(false)
    expect(existsSync(resolve(process.cwd(), 'scripts/operator-registration-smoke.mjs'))).toBe(false)
  })
})
