import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getBrandTagline, getMessage, LOCALE_MANIFEST } from '../../../../packages/i18n/src'

const read = (relativePath: string) => readFileSync(resolve(process.cwd(), relativePath), 'utf8')

describe('public frontend i18n', () => {
  it('defines one shared 53-locale registry with English as the default', () => {
    const locale = read('src/app/(frontend)/i18n/public-locale.ts')
    const shared = read('../../packages/i18n/src/index.ts')
    const manifest = JSON.parse(read('../../packages/i18n/locales.json')) as {
      defaultLocale: string
      rtlLocales: string[]
      locales: Array<{ id: string; label: string; tag: string; direction: string }>
    }

    expect(locale).toContain('export type PublicLocale = LocaleId')
    expect(locale).toContain('normalizeLocale')
    expect(locale).toContain('LOCALE_MANIFEST.locales.map')
    expect(shared).toContain("import manifest from '../locales.json'")
    expect(manifest.defaultLocale).toBe('en')
    expect(manifest.locales).toHaveLength(53)
    expect(new Set(manifest.locales.map(({ id }) => id)).size).toBe(53)
    expect(manifest.locales.some(({ id, label }) => id === 'zh' && label === '简体中文')).toBe(true)
    expect(manifest.locales.some(({ id, label }) => id === 'tw' && label === '繁體中文')).toBe(true)
    expect(manifest.rtlLocales).toEqual(['ar', 'fa', 'ur', 'he'])
    expect(manifest.locales.filter(({ direction }) => direction === 'rtl').map(({ id }) => id)).toEqual(manifest.rtlLocales)
  })


  it('uses a non-fallback brand tagline for every registered locale on the homepage', () => {
    const manifest = JSON.parse(read('../../packages/i18n/locales.json')) as { locales: Array<{ id: string }> }
    const taglines = JSON.parse(read('../../packages/i18n/brand-taglines.json')) as Record<string, string>
    const shared = read('../../packages/i18n/src/index.ts')
    const taglineModule = read('../../packages/i18n/src/brand-taglines.ts')
    const cloneCopy = read('src/app/(twitter-clone)/twitter-clone-copy.ts')

    expect(Object.keys(taglines).sort()).toEqual(manifest.locales.map(({ id }) => id).sort())
    for (const locale of manifest.locales) expect(taglines[locale.id]?.trim().length).toBeGreaterThan(0)
    for (const locale of LOCALE_MANIFEST.locales) expect(getBrandTagline(locale.id)).toBe(taglines[locale.id])
    expect(taglines.en).toBe('The World, Within Reach.')
    expect(taglines.zh).toBe('世界，触手可及。')
    expect(taglines.tw).toBe('世界，觸手可及。')
    expect(shared).toContain("export { getBrandTagline } from './brand-taglines'")
    expect(taglineModule).toContain('BRAND_TAGLINES[locale] ?? BRAND_TAGLINES.en')
    expect(cloneCopy).toContain('brandTagline: getBrandTagline(locale)')
  })

  it('wires the selected locale through the public shells and account entry points', () => {
    const locale = read('src/app/(frontend)/i18n/public-locale.ts')
    const toggle = read('src/app/(frontend)/i18n/PublicLanguageToggle.tsx')
    const globeMenu = read('src/app/(frontend)/i18n/GlobeLanguageMenu.tsx')
    const landing = read('src/app/(twitter-clone)/page.tsx')
    const landingView = read('src/app/(twitter-clone)/TwitterCloneLanding.tsx')
    const home = read('src/app/(twitter-clone)/home/page.tsx')
    const shell = read('src/app/(twitter-clone)/TwitterCloneSecondaryPageLayout.tsx')
    const feed = read('src/app/(twitter-clone)/TwitterCloneHomeFeed.tsx')
    const cloneCopy = read('src/app/(twitter-clone)/twitter-clone-copy.ts')
    const browse = read('src/app/(frontend)/content/ContentBrowsePage.tsx')
    const browseRoute = read('src/app/(twitter-clone)/content/page.tsx')
    const detail = read('src/app/(frontend)/content/[contentId]/ContentDetailClient.tsx')
    const detailPage = read('src/app/(twitter-clone)/content/[contentId]/page.tsx')
    const comments = read('src/app/(frontend)/content/[contentId]/ContentComments.tsx')
    const frontendLayout = read('src/app/(frontend)/layout.tsx')
    const registerPage = read('src/app/(frontend)/register/page.tsx')
    const loginPage = read('src/app/(twitter-clone)/login/page.tsx')
    const verifyEmailPage = read('src/app/(frontend)/verify-email/page.tsx')
    const forgotPasswordPage = read('src/app/(frontend)/forgot-password/page.tsx')
    const resetPasswordPage = read('src/app/(frontend)/reset-password/page.tsx')

    expect(toggle).toContain('GlobeLanguageMenu')
    expect(toggle).not.toContain('setPublicLocaleCookie')
    expect(globeMenu).toContain('PUBLIC_LOCALES')
    expect(globeMenu).toContain('normalizePublicLocale')
    expect(globeMenu).toContain('normalizePublicLocale')
    expect(globeMenu).toContain('PUBLIC_LOCALES')
    expect(globeMenu).toContain('getPublicMessage(selectedLanguage')
    const layout = read('src/app/(twitter-clone)/layout.tsx')
    expect(layout).toContain('isPublicLocaleRtl(locale)')
    expect(layout).toContain('dir={direction}')
    expect(frontendLayout).toContain('getPublicLocaleTag(locale)')
    expect(frontendLayout).toContain('dir={direction}')
    expect(registerPage).toContain('<PublicLanguageToggle locale={locale} />')
    expect(loginPage).toContain('<PublicLanguageToggle locale={locale} />')
    expect(verifyEmailPage).toContain('<PublicLanguageToggle locale={locale} />')
    expect(forgotPasswordPage).toContain('<PublicLanguageToggle locale={locale} reloadOnChange={false} />')
    expect(resetPasswordPage).toContain('<PublicLanguageToggle locale={locale} reloadOnChange={false} />')
    const localeManifest = JSON.parse(read('../../packages/i18n/locales.json')) as {
      defaultLocale: string
      rtlLocales: string[]
      locales: Array<{ id: string; label: string; tag: string; direction: string }>
    }
    expect(locale).toContain('LOCALE_MANIFEST.locales.map(({ id, label }) => ({ value: id, label }))')
    expect(localeManifest.defaultLocale).toBe('en')
    expect(localeManifest.locales).toHaveLength(53)
    for (const localeId of ['vi', 'ar', 'it', 'pl', 'nl', 'th', 'fa', 'bn', 'ur', 'he', 'uz']) {
      expect(localeManifest.locales.map(({ id }) => id)).toContain(localeId)
    }
    expect(localeManifest.rtlLocales).toEqual(['ar', 'fa', 'ur', 'he'])
    expect(localeManifest.locales.filter(({ direction }) => direction === 'rtl').map(({ id }) => id)).toEqual(localeManifest.rtlLocales)
    expect(globeMenu).toContain("setPublicLocaleCookie(language.value, 'guest')")
    expect(globeMenu).toContain("setPublicLocaleCookie(language.value, 'account')")
    expect(locale).toContain('document.cookie = PUBLIC_LOCALE_COOKIE')
    expect(globeMenu).toContain('window.location.reload()')
    expect(landing).toContain('normalizePublicLocale(localeCookie)')
    expect(locale).toContain("export const getPublicCopy = (locale: PublicLocale): Copy => copy[locale] ?? copy.en!")
    expect(landingView).toContain('<PublicLanguageToggle locale={locale} />')
    expect(landingView).toContain('copy.landing.brandTagline')
    expect(cloneCopy).toContain('zh: {')
    expect(cloneCopy).toContain('tw: {')
    expect(shell).toContain('<PublicLanguageToggle locale={locale} />')
    expect(home).toContain('<TwitterCloneHomeFeed key={feedMode} initialPage={initialPage} locale={locale} feedMode={feedMode} />')
    expect(feed).toContain('locale={locale}')
    expect(feed).not.toContain('locale="en"')
    expect(home).toContain('async function loadInitialContent(requestHeaders: Headers, locale: PublicLocale)')
    expect(home).toContain('getPublicLocaleTag(locale)')
    expect(home).toContain('await loadInitialContent(await headers(), locale)')
    expect(home).toContain("forwarded.set('accept-language', language)")
    expect(home).toContain("normalizePublicLocale((await cookies()).get('luckread-ui-locale')?.value)")
    expect(browse).toContain('<TwitterCloneSecondaryPageLayout')
    expect(browse).toContain('title={copy.content.title}')
    expect(browse).toContain('active="explore"')
    expect(browseRoute).toContain("import ContentBrowsePage from '../../(frontend)/content/ContentBrowsePage'")
    expect(detail).toContain('<PublicLanguageToggle locale={locale} />')
    expect(detail).toContain('locale={locale}')
    expect(comments).toContain("getPublicMessage(locale, 'content.comments.title')")
    expect(comments).toContain('getPublicLocaleTag(locale)')
    expect(comments).not.toContain('getPublicCopy(locale)')
    expect(existsSync(resolve(process.cwd(), 'src/app/(frontend)/zh'))).toBe(false)
    expect(existsSync(resolve(process.cwd(), 'src/app/(frontend)/en'))).toBe(false)
    expect(existsSync(resolve(process.cwd(), 'src/app/(frontend)/tw'))).toBe(false)
  })

  it('localizes login and registration entry screens through the shared locale catalogs', () => {
    const loginForm = read('src/app/(frontend)/login/LoginForm.tsx')
    const loginPage = read('src/app/(twitter-clone)/login/page.tsx')
    const registerForm = read('src/app/(frontend)/register/RegisterForm.tsx')
    const registerPage = read('src/app/(frontend)/register/page.tsx')
    const loginChallenge = read('src/app/(frontend)/login/LoginTurnstile.tsx')
    const registerChallenge = read('src/app/(frontend)/register/RegisterTurnstile.tsx')

    expect(getMessage('en', 'auth.login.title')).toBe('Sign in to LuckRead')
    expect(getMessage('zh', 'auth.login.title')).toBe('登录 LuckRead')
    expect(getMessage('tw', 'auth.login.title')).toBe('登入 LuckRead')
    expect(getMessage('en', 'auth.register.title')).toBe('Create your account')
    expect(getMessage('zh', 'auth.register.title')).toBe('创建账号')
    expect(getMessage('tw', 'auth.register.title')).toBe('建立帳號')
    expect(getMessage('ja', 'auth.login.title')).toBe(getMessage('en', 'auth.login.title'))
    expect(getMessage('ar', 'auth.register.title')).toBe(getMessage('en', 'auth.register.title'))

    expect(loginForm).toContain('getPublicMessage(locale, key)')
    expect(loginPage).toContain('<LoginForm locale={locale} />')
    expect(registerForm).toContain('getPublicMessage(locale, key)')
    expect(registerForm).toContain('getBrandTagline(locale)')
    expect(registerPage).toContain('<RegisterForm policyVersion={policyVersion} locale={locale} />')
    expect(loginForm).toContain('<LoginTurnstile key={challengeResetVersion} locale={locale}')
    expect(registerForm).toContain('<RegisterTurnstile locale={locale}')
    expect(loginChallenge).toContain("t('auth.turnstile.loginNotConfigured')")
    expect(registerChallenge).toContain("t('auth.turnstile.registerNotConfigured')")
  })

  it('localizes password recovery, email verification, and MFA screens through shared catalogs', () => {
    const forgot = read('src/app/(frontend)/forgot-password/page.tsx')
    const reset = read('src/app/(frontend)/reset-password/page.tsx')
    const verifyPage = read('src/app/(frontend)/verify-email/page.tsx')
    const verifyForm = read('src/app/(frontend)/verify-email/VerifyEmailForm.tsx')
    const mfa = read('src/app/(frontend)/login/mfa/page.tsx')
    const twoFactor = read('src/app/(frontend)/login/two-factor/page.tsx')
    const languageMenu = read('src/app/(frontend)/i18n/GlobeLanguageMenu.tsx')
    const languageToggle = read('src/app/(frontend)/i18n/PublicLanguageToggle.tsx')

    expect(getMessage('en', 'auth.recovery.forgotTitle')).toBe('Reset your password')
    expect(getMessage('zh', 'auth.recovery.forgotTitle')).toBe('找回密码')
    expect(getMessage('tw', 'auth.recovery.forgotTitle')).toBe('找回密碼')
    expect(getMessage('en', 'auth.recovery.mfaTitle')).toBe('Set up two-factor authentication')
    expect(getMessage('zh', 'auth.recovery.twoFactorTitle')).toBe('双重验证')
    expect(getMessage('tw', 'auth.recovery.twoFactorTitle')).toBe('雙重驗證')
    expect(getMessage('ja', 'auth.recovery.resetTitle')).toBe(getMessage('en', 'auth.recovery.resetTitle'))
    expect(getMessage('ar', 'auth.recovery.verifyTitle')).toBe(getMessage('en', 'auth.recovery.verifyTitle'))

    for (const source of [forgot, reset, verifyPage, verifyForm, mfa, twoFactor]) {
      expect(source).toContain('getPublicMessage(locale, key)')
    }
    expect(forgot).toContain('<PublicLanguageToggle locale={locale} reloadOnChange={false} />')
    expect(reset).toContain('<PublicLanguageToggle locale={locale} reloadOnChange={false} />')
    expect(reset).toContain('<ResetPasswordForm locale={locale} />')
    expect(verifyPage).toContain('<PublicLanguageToggle locale={locale} />')
    expect(verifyPage).toContain('<VerifyEmailForm locale={locale} />')
    expect(mfa).toContain('<PublicLanguageToggle locale={locale} reloadOnChange={false} />')
    expect(twoFactor).toContain('<PublicLanguageToggle locale={locale} reloadOnChange={false} />')
    expect(twoFactor).toContain('PUBLIC_AUTH_STATE_CHANGE_EVENT')
    expect(languageToggle).toContain('reloadOnChange = true')
    expect(languageMenu).toContain('if (reloadOnChange) window.location.reload()')
    expect(languageMenu).toContain("t('common.languageSaving')")
    expect(languageMenu).toContain("t('common.languageVersionConflict')")
    for (const statefulPage of [forgot, reset, mfa, twoFactor]) {
      expect(statefulPage).toContain('reloadOnChange={false}')
    }
  })

  it('keeps public content links on immutable slugs', () => {
    const browse = read('src/app/(frontend)/content/ContentBrowsePage.tsx')
    const detail = read('src/app/(frontend)/content/[contentId]/ContentDetailClient.tsx')
    const detailPage = read('src/app/(twitter-clone)/content/[contentId]/page.tsx')
    const sharedRoutes = read('src/app/(frontend)/content/PublicContentRoutes.tsx')

    expect(browse).toContain('const href = buildPublicContentHref(item)')
    expect(browse).toContain('href={href}')
    expect(detail).toContain("fetchJson<Content>(`/api/v1/contents/${encodeURIComponent(contentId)}`")
    expect(detailPage).toContain('generateLegacyContentMetadata(contentId)')
    expect(detailPage).toContain('renderLegacyContentRoute(contentId)')
    expect(sharedRoutes).toContain('alternates:')
    expect(sharedRoutes).toContain('permanentRedirect')
  })
})
