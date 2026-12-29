import Link from 'next/link'
import '../../../styles/account-auth.css'
import LuckReadWordmark from '../../../components/LuckReadWordmark'

import VerifyEmailForm from './VerifyEmailForm'
import { cookies } from 'next/headers'
import PublicLanguageToggle from '../i18n/PublicLanguageToggle'
import { getPublicMessage, normalizePublicLocale } from '../i18n/public-locale'

export default async function VerifyEmailPage() {
  const locale = normalizePublicLocale((await cookies()).get('luckread-ui-locale')?.value)
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  return (
    <>
      <div className="fixed right-4 top-4 z-50"><PublicLanguageToggle locale={locale} /></div>
    <main className="lr-account-auth-page min-h-screen bg-main-background px-4 py-10 text-light-primary dark:text-dark-primary">
      <section className="mx-auto flex w-full max-w-xl flex-col gap-5 border-x border-light-border px-6 py-8 dark:border-dark-border" aria-labelledby="verify-email-title">
        <Link className="mb-2 inline-flex" href="/" aria-label="LuckRead"><LuckReadWordmark className="text-2xl text-light-primary dark:text-dark-primary" /></Link>
        <h1 id="verify-email-title">{t('auth.recovery.verifyTitle')}</h1>
        <p className="text-sm text-light-secondary dark:text-dark-secondary">
          {t('auth.recovery.verifyDescription')}
        </p>
        <VerifyEmailForm locale={locale} />
        <div className="mt-5 flex justify-between gap-3">
          <Link className="text-sm font-medium text-main-accent hover:underline" href="/login">{t('auth.register.goLogin')}</Link>
          <Link className="text-sm font-medium text-main-accent hover:underline" href="/register">{t('auth.recovery.verifyCreateAccount')}</Link>
        </div>
      </section>
    </main>
    </>
  )
}
