import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const exists = (path: string) => existsSync(resolve(process.cwd(), path))
const collectSourceFiles = (directory: string): string[] =>
  readdirSync(directory).flatMap((entry) => {
    const path = resolve(directory, entry)
    if (statSync(path).isDirectory()) return collectSourceFiles(path)
    return /\.(?:[cm]?[jt]sx?)$/.test(entry) ? [path] : []
  })

describe('W02 terminal identity authority boundary', () => {
  it('removes all W01 public identity, email and generic Better Auth proxy routes', () => {
    const retired = [
      'src/app/api/auth/[...segments]/route.ts',
      'src/app/auth/register/route.ts',
      'src/app/auth/login/route.ts',
      'src/app/auth/logout/route.ts',
      'src/app/auth/session/route.ts',
      'src/app/auth/sessions/[[...segments]]/route.ts',
      'src/app/auth/password/reset/request/route.ts',
      'src/app/auth/password/reset/confirm/route.ts',
      'src/app/auth/password/change/route.ts',
      'src/app/auth/mfa/route.ts',
      'src/app/api/v1/auth/register/route.ts',
      'src/app/api/v1/auth/verification/send/route.ts',
      'src/app/api/v1/auth/verification/complete/route.ts',
    ]
    for (const path of retired) expect(exists(path), path).toBe(false)
  })

  it('removes W01 self-profile proxy routes and exposes the profile authority in W02', () => {
    expect(exists('src/app/api/v1/users/me/route.ts')).toBe(false)
    expect(exists('src/app/(payload)/api/users/me/route.ts')).toBe(false)
    const profile = read('../W02-identity/src/auth/public-self-profile-route.ts')
    expect(profile).toContain('resolveBetterAuthPrincipal')
    expect(profile).toContain('updateSelfIdentityProfile')
    expect(profile).toContain('selfProfileEtag')
  })

  it('removes the W01 Resend webhook proxy and accepts the signed webhook at W02', () => {
    expect(exists('src/app/api/webhooks/resend/route.ts')).toBe(false)
    expect(exists('src/auth/resend-webhook-proxy.ts')).toBe(false)
    const w02 = read('../W02-identity/src/index.ts')
    expect(w02).toContain('runtimeUrls.internalHost')
    expect(w02).toContain('runtimeUrls.publicHost')
    expect(w02).toContain('handleResendWebhookRequest(request, env.RESEND_WEBHOOK_SECRET)')
  })

  it('routes every first-party H5 identity operation directly to the fixed W02 SSO origin', () => {
    const expectations: Array<[string, string[]]> = [
      ['src/app/(frontend)/register/RegisterForm.tsx', ['/v1/auth/register', '/v1/auth/verification/send']],
      ['src/app/(frontend)/login/LoginForm.tsx', ['/v1/auth/login', '/v1/auth/verification/send']],
      ['src/app/(frontend)/verify-email/VerifyEmailForm.tsx', ['/v1/auth/verification/send']],
      ['src/app/(frontend)/forgot-password/page.tsx', ['/v1/auth/password/reset/request']],
      ['src/app/(frontend)/reset-password/page.tsx', ['/v1/auth/password/reset/confirm']],
      ['src/app/(twitter-clone)/me/password/page.tsx', ['/v1/auth/password/change']],
      ['src/app/(twitter-clone)/me/profile/page.tsx', ['/v1/auth/logout']],
      ['src/app/(twitter-clone)/me/sessions/page.tsx', ['/v1/auth/sessions']],
      ['src/app/(frontend)/login/mfa/page.tsx', ['/v1/auth/mfa/enrollment', '/v1/auth/mfa/enrollment/confirm']],
      ['src/app/(frontend)/login/two-factor/page.tsx', ['/v1/auth/mfa/challenge/verify']],
      ['src/app/(frontend)/membership-gifts/MembershipGiftsClient.tsx', ['/v1/auth/principal']],
    ]
    for (const [path, routes] of expectations) {
      const source = read(path)
      for (const route of routes) {
        expect(source).toContain('https://sso.luckread.com' + route)
      }
    }
  })

  it('exposes the direct public identity route families only in W02', () => {
    const index = read('../W02-identity/src/index.ts')
    for (const route of [
      '/v1/auth/register',
      '/v1/auth/login',
      '/v1/auth/verification/send',
      '/v1/auth/verification/complete',
      '/v1/auth/password/reset/request',
      '/v1/auth/password/reset/confirm',
      '/v1/auth/password/change',
      '/v1/auth/session',
      '/v1/auth/logout',
      '/v1/auth/sessions',
      '/v1/auth/principal',
    ]) expect(index).toContain(route)
    expect(index).toContain('handlePublicMfaRequest')
    expect(index).toContain('handlePublicSessionRequest')
    expect(index).toContain('handlePublicPasswordRequest')
    expect(index).toContain('handlePublicVerificationCompletion')
    expect(index).toContain('handlePublicLoginRequest')
  })

  it('keeps Better Auth email delivery and account activation inside W02', () => {
    const auth = read('../W02-identity/src/auth/better-auth.ts')
    const runtimeOrigins = read('../W02-identity/src/auth/runtime-origins.ts')
    const sender = read('../W02-identity/src/auth/resend-email.ts')
    expect(auth).toContain('baseURL: runtimeUrls.authBaseUrl')
    expect(auth).toContain('domain: runtimeUrls.cookieDomain')
    expect(runtimeOrigins).toContain("authBaseUrl: 'https://luckread.com'")
    expect(runtimeOrigins).toContain("cookieDomain: '.luckread.com'")
    expect(auth).toContain('sendVerificationEmail: async ({ user, url })')
    expect(auth).toContain('afterEmailVerification: async (user)')
    expect(auth).toContain('afterEmailVerified: async (userId, now) =>')
    expect(auth).toContain('sendResendEmail')
    expect(sender).toContain('AbortSignal.timeout(10_000)')
    expect(sender).toContain('providerMessageId')
  })

  it('prevents W01 runtime source from regaining account-email providers or Better Auth ownership', () => {
    const sourceRoot = resolve(process.cwd(), 'src')
    const source = collectSourceFiles(sourceRoot)
      .filter((path) => !/\.test\.[cm]?[jt]sx?$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n')
    for (const forbidden of [
      /\bRESEND_API_KEY\b/,
      /\bRESEND_WEBHOOK_SECRET\b/,
      /\bsendResendEmail\b/,
      /\bhandleResendWebhookRequest\b/,
      /https:\/\/api\.resend\.com\b/,
      /from\s+['"]better-auth(?:\/|['"])/,
      /from\s+['"]@resend\//,
      /\bproxyBetterAuth\b/,
    ]) expect(source).not.toMatch(forbidden)
  })

  it('keeps W01 content principal resolution without an identity or email proxy', () => {
    const content = read('src/content/w03-content-client.ts')
    const social = read('src/social/w05-social-client.ts')
    const client = read('src/auth/w02-session-client.ts')
    expect(content).toContain('getBetterAuthPrincipal')
    expect(social).toContain('resolveContentPrincipal')
    expect(social).toContain("'/internal/identity/mentions/resolve'")
    expect(client).toContain('callW02')
    expect(client).not.toContain('proxyBetterAuth')
    expect(client).not.toContain('sendVerificationEmail')
  })
})
