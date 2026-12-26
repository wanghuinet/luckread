import type { Metadata } from 'next'
import React from 'react'
import { cookies } from 'next/headers'
import { getPublicLocaleTag, isPublicLocaleRtl, normalizePublicLocale } from './i18n/public-locale'

import UmamiAnalytics from './UmamiAnalytics'
import './styles.css'

export const metadata: Metadata = {
  description: 'LuckRead is a global platform for creators and readers. Discover ideas, share your work, and connect through content.',
  title: 'LuckRead · The World, Within Reach.',
}

export default async function RootLayout(props: { children: React.ReactNode }) {
  const { children } = props
  const locale = normalizePublicLocale((await cookies()).get('luckread-ui-locale')?.value)
  const language = getPublicLocaleTag(locale)
  const direction = isPublicLocaleRtl(locale) ? 'rtl' : 'ltr'
  return (
    <html className="frontend-legacy-root" lang={language} dir={direction}>
      <body>
        <UmamiAnalytics />
        <main>{children}</main>
      </body>
    </html>
  )
}
