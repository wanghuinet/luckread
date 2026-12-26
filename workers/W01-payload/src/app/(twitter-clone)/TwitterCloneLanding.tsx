import Image from 'next/image'
import Link from 'next/link'
import LuckReadWordmark from '../../components/LuckReadWordmark'
import PublicLanguageToggle from '../(frontend)/i18n/PublicLanguageToggle'
import TwitterCloneThemeToggle from './TwitterCloneThemeToggle'
import type { PublicLocale } from '../(frontend)/i18n/public-locale'
import { getTwitterCloneCopy } from './twitter-clone-copy'

export default function TwitterCloneLanding({ locale }: { locale: PublicLocale }) {
  const copy = getTwitterCloneCopy(locale)
  return <div className="grid min-h-screen grid-rows-[1fr,auto] bg-main-background text-light-primary dark:text-dark-primary">
    <main className="grid min-h-[calc(100vh-64px)] lg:grid-cols-[1fr,45vw]">
      <div className="relative hidden items-center justify-center overflow-hidden lg:flex">
        <Image alt="" className="object-cover" fill priority sizes="55vw" src="/twitter-clone/assets/twitter-banner.png" />
        <div className="absolute inset-0 bg-black/10" />
        <div className="absolute inset-0 flex items-center justify-center"><LuckReadWordmark className="text-[clamp(4rem,12vw,11rem)] text-white/95" /></div>
      </div>
      <div className="flex flex-col items-center justify-between gap-6 p-8 lg:items-start lg:justify-center">
        <div className="flex w-full max-w-xs items-center justify-between lg:max-w-sm"><LuckReadWordmark className="text-3xl text-accent-blue lg:text-5xl dark:text-twitter-icon" /><div className="flex items-center gap-2"><TwitterCloneThemeToggle locale={locale} /><PublicLanguageToggle locale={locale} /></div></div>
        <div className="flex max-w-xs flex-col gap-4 font-twitter-chirp-extended lg:max-w-none lg:gap-16">
          <h1 className="text-3xl leading-tight lg:text-6xl">{copy.landing.happeningNow}</h1>
          <h2 className="hidden text-xl lg:block lg:text-3xl">{copy.landing.joinToday}</h2>
        </div>
        <div className="flex w-full max-w-xs flex-col gap-6 lg:max-w-sm">
          <div className="grid gap-3 font-bold">
            <Link className="flex justify-center rounded-full border border-light-line-reply bg-white px-4 py-3 text-light-primary transition hover:bg-[#e6e6e6] active:bg-[#cccccc] dark:border-0" href="/register">{copy.landing.signUp}</Link>
            <div className="grid w-full grid-cols-[1fr,auto,1fr] items-center gap-2"><i className="border-b border-light-border dark:border-dark-border" /><p className="text-sm">{copy.landing.or}</p><i className="border-b border-light-border dark:border-dark-border" /></div>
            <Link className="flex justify-center rounded-full bg-main-accent px-4 py-3 text-white transition hover:brightness-90 active:brightness-75" href="/login">{copy.landing.signIn}</Link>
            <p className="text-xs leading-relaxed text-light-secondary dark:text-dark-secondary">{copy.landing.termsNotice}</p>
          </div>
          <div className="flex flex-col gap-3"><p className="font-bold">{copy.landing.alreadyHaveAccount}</p><Link className="flex justify-center rounded-full border border-light-line-reply px-4 py-3 font-bold text-main-accent transition hover:bg-main-accent/10 dark:border-dark-border" href="/login">{copy.landing.signIn}</Link></div>
        </div>
      </div>
    </main>
    <footer className="hidden justify-center px-4 py-5 text-sm text-light-secondary dark:text-dark-secondary lg:flex"><nav className="flex flex-wrap justify-center gap-4 gap-y-2">
      <Link className="custom-underline" data-umami-event="content-discovery-open" href="/content">{copy.landing.explore}</Link><Link className="custom-underline" data-umami-event="short-video-discovery-open" href="/shorts">{copy.landing.shortVideos}</Link><Link className="custom-underline" data-umami-event="creator-center-open" href="/creator-center">{copy.landing.creatorStudio}</Link><Link className="custom-underline" href="/me/subscriptions">{copy.landing.subscriptions}</Link><span>© LuckRead</span>
    </nav></footer>
  </div>
}
