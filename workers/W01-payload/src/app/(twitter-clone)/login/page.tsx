import { Suspense } from 'react'
import Link from 'next/link'
import LoginForm from '../../(frontend)/login/LoginForm'
import LuckReadWordmark from '../../../components/LuckReadWordmark'
import { cookies } from 'next/headers'
import PublicLanguageToggle from '../../(frontend)/i18n/PublicLanguageToggle'
import { getPublicMessage, normalizePublicLocale } from '../../(frontend)/i18n/public-locale'

export default async function LoginPage() {
  const locale = normalizePublicLocale((await cookies()).get('luckread-ui-locale')?.value)
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(locale, key)
  return <div className="min-h-screen bg-main-background text-light-primary dark:text-dark-primary">
    <div className="fixed right-4 top-4 z-50"><PublicLanguageToggle locale={locale} /></div>
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col border-x border-light-border dark:border-dark-border">
      <header className="sticky top-0 z-10 flex items-center gap-6 bg-main-background/60 px-4 py-3 backdrop-blur-md">
        <Link aria-label="LuckRead" className="custom-button main-tab text-accent-blue dark:text-twitter-icon" href="/"><LuckReadWordmark className="text-2xl text-accent-blue dark:text-twitter-icon" /></Link><h1 className="text-xl font-bold">{t('auth.login.title')}</h1>
      </header>
      <section className="flex flex-col gap-6 px-8 py-10"><h2 className="font-twitter-chirp-extended text-3xl">{t('auth.login.welcome')}</h2>
        <Suspense fallback={<p className="text-sm text-light-secondary dark:text-dark-secondary">{t('auth.login.loading')}</p>}><LoginForm locale={locale} /></Suspense>
        <p className="text-center text-sm text-light-secondary dark:text-dark-secondary">{t('auth.login.noAccount')} <Link className="text-main-accent hover:underline" href="/register">{t('auth.login.signUp')}</Link></p>
      </section>
    </main>
  </div>
}
