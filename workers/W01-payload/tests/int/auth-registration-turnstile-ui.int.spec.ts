import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('registration Turnstile UI boundary', () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

  it('loads only the configured public site key and binds the registration action', () => {
    const widget = read('src/app/(frontend)/register/RegisterTurnstile.tsx')
    expect(widget).toContain('process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY')
    expect(widget).toContain('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit')
    expect(widget).toContain("action: 'auth_register'")
    expect(widget).toContain("sitekey: siteKey")
  })

  it('fails closed when the public site key is absent or the widget fails', () => {
    const widget = read('src/app/(frontend)/register/RegisterTurnstile.tsx')
    expect(widget).toContain('if (!siteKey || !containerRef.current) return')
    expect(widget).toContain('注册安全验证尚未配置')
    expect(widget).toContain("onTokenChange('')")
    expect(widget).toContain("'error-callback'")
    expect(widget).toContain("'expired-callback'")
  })

  it('requires a challenge token and forwards it only as the W01 ingress challenge header', () => {
    const form = read('src/app/(frontend)/register/RegisterForm.tsx')
    expect(form).toContain('if (!captchaToken)')
    expect(form).toContain("'x-captcha-response': captchaToken")
    expect(form).toContain("disabled={status === 'submitting' || !captchaToken}")
    expect(form).toContain('<RegisterTurnstile onTokenChange={setCaptchaToken}')
  })

  it('forces a fresh one-use challenge token after every registration attempt', () => {
    const form = read('src/app/(frontend)/register/RegisterForm.tsx')
    expect(form).toContain("setCaptchaToken('')")
    expect(form).toContain('setCaptchaResetVersion((version) => version + 1)')
    expect(form).toContain('finally {')
  })

  it('maps registration policy, origin, validation and idempotency errors to actionable messages', () => {
    const form = read('src/app/(frontend)/register/RegisterForm.tsx')
    expect(form).toContain("code === 'CONSENT_POLICY_VERSION_INVALID'")
    expect(form).toContain("code === 'CONSENT_CONFLICT'")
    expect(form).toContain("code === 'INVALID_ORIGIN' || response.status === 403")
    expect(form).toContain("code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' || code === 'REGISTRATION_OPERATION_CONFLICT'")
    expect(form).toContain("code === 'VALIDATION_FAILED'")
    expect(form).toContain("code === 'USERNAME_TAKEN' || code === 'USERNAME_ALREADY_EXISTS'")
    expect(form).toContain("code || 'UNKNOWN_ERROR'")
    expect(form).toContain('联系支持并提供此错误代码')
    expect(form).not.toContain('注册信息未通过校验，请检查邮箱、用户名和密码格式后重试。')
  })

  it('reads RFC 9457 root codes and detail while retaining legacy error envelopes', () => {
    const form = read('src/app/(frontend)/register/RegisterForm.tsx')
    expect(form).toContain('apiError?.code ?? apiError?.error?.code')
    expect(form).toContain('apiError?.detail ?? apiError?.error?.message')
    expect(form).toContain("candidateCode.toUpperCase()")
  })

  it('keeps registration recovery messages non-enumerating and honors server backoff', () => {
    const form = read('src/app/(frontend)/register/RegisterForm.tsx')
    expect(form).toContain("code === 'CHALLENGE_REQUIRED'")
    expect(form).toContain("code === 'RATE_LIMITED' || response.status === 429")
    expect(form).toContain("response.headers.get('retry-after')")
    expect(form).toContain("code === 'SERVICE_UNAVAILABLE' || response.status >= 500")
    expect(form).toContain("code === 'REGISTRATION_IN_PROGRESS'")
    expect(form).not.toContain('EMAIL_ALREADY_REGISTERED')
    expect(form).not.toContain('该邮箱可能已注册')
  })
})
