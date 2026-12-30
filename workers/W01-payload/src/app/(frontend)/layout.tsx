import type { Metadata } from 'next'
import React from 'react'
import { cookies } from 'next/headers'
import { getPublicLocaleTag, isPublicLocaleRtl, normalizePublicLocale } from './i18n/public-locale'
import PublicLocaleBootstrap from './i18n/PublicLocaleBootstrap'

import UmamiAnalytics from './UmamiAnalytics'
import './styles.css'

export const metadata: Metadata = {
  description: 'LuckRead is a global platform for creators and readers. Discover ideas, share your work, and connect through content.',
  title: 'LuckRead · The World, Within Reach.',
}

export default async function RootLayout(props: { children: React.ReactNode }) {
  const { children } = props
  const cookieStore = await cookies()
  const locale = normalizePublicLocale(cookieStore.get('luckread-ui-locale')?.value)
  const hasSession = ['better-auth.session_token', '__Secure-better-auth.session_token', '__Host-better-auth.session_token']
    .some((name) => Boolean(cookieStore.get(name)?.value))
  const language = getPublicLocaleTag(locale)
  const direction = isPublicLocaleRtl(locale) ? 'rtl' : 'ltr'
  return (
    <html className="frontend-legacy-root" lang={language} dir={direction}>
      <body>
        <PublicLocaleBootstrap hasSession={hasSession} />
        <UmamiAnalytics />
        <main>{children}</main>
      </body>
    </html>
  )
}
