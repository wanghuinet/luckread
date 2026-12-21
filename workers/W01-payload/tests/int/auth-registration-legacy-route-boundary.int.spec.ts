import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('REG-S6 W01 registration ownership boundary', () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

  it('keeps raw Better Auth registration and verification-send endpoints closed', () => {
    const source = read('src/app/api/auth/[...segments]/route.ts')

    expect(source).toContain('const publicBetterAuthEndpointMethods')
    expect(source).toContain('new Map()')
    expect(source).toContain("'sign-up/email'")
    expect(source).toContain("'send-verification-email'")
    expect(source).toContain("return errorResponse(")
    expect(source).toContain("'NOT_FOUND'")
    expect(source).toContain('Raw Better Auth endpoints are not a public registration contract')
  })

  it('exposes registration only through the W01 ingress proxy to W02', () => {
    const source = read('src/app/auth/register/route.ts')

    expect(source).toContain("https://luckread-w02.internal/internal/auth/registration/execute")
    expect(source).toContain("'x-luckread-caller': 'W01'")
    expect(source).toContain("'idempotency-key': idempotencyKey")
    expect(source).not.toContain('getW01RegistrationPersistenceStore')
    expect(source).not.toContain('prepareRegistrationIdentity(')
    expect(source).not.toContain('INSERT INTO auth_registration_envelopes')
    expect(source).not.toContain('INSERT INTO consents')
  })
})
