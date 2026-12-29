import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('Register form status accessibility', () => {
  it('exposes busy submission and polite success status', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/app/(frontend)/register/RegisterForm.tsx'), 'utf8')

    expect(source).toContain('<div className="grid gap-4 rounded-2xl border border-light-border p-4 dark:border-dark-border" role="status" aria-live="polite">')
    expect(source).toContain('aria-busy={status === \'submitting\'}')
    expect(source).toContain("disabled={status === 'submitting' || !captchaToken}")
    expect(source).toContain('<p className="rounded-xl border border-accent-red/20 bg-accent-red/10 p-3 text-sm text-accent-red" role="alert">')
  })

  it('aligns password validation with the W02 Better Auth policy', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/app/(frontend)/register/RegisterForm.tsx'), 'utf8')
    expect(source).toContain('const passwordLength = Array.from(password).length')
    expect(source).toContain('passwordLength < 15 || passwordLength > 128')
    expect(source).toContain('minLength={15}')
    expect(source).toContain('maxLength={256}')
    expect(source.match(/maxLength=\{256\}/g)).toHaveLength(2)
    expect(source).toContain("t('auth.register.passwordLength')")
  })

  it('counts password Unicode code points like W02 and allows 128 supplementary characters in the input', () => {
    expect(Array.from('😀'.repeat(15)).length).toBe(15)
    expect(Array.from('😀'.repeat(128)).length).toBe(128)
    expect(Array.from('😀'.repeat(129)).length).toBe(129)
    const source = readFileSync(resolve(process.cwd(), 'src/app/(frontend)/register/RegisterForm.tsx'), 'utf8')
    expect(source).toContain('const passwordLength = Array.from(password).length')
    expect(source).toContain('maxLength={256}')
  })

  it('validates email format before sending registration to W02', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/app/(frontend)/register/RegisterForm.tsx'), 'utf8')
    expect(source).toContain('normalizedEmail.length > 254')
    expect(source).toContain("t('auth.register.emailInvalid')")
    expect(source).toContain('!/^[A-Za-z0-9]{6,32}$/.test(normalizedUsername)')
    expect(source).toContain("t('auth.register.usernameInvalid')")
  })
})
