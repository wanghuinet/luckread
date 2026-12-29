'use client'

import { useSyncExternalStore } from 'react'

import GlobeLanguageMenu from './GlobeLanguageMenu'
import { readPublicLocaleCookie, subscribePublicLocale, type PublicLocale } from './public-locale'

export const usePublicLocale = (serverLocale: PublicLocale = 'en'): PublicLocale => useSyncExternalStore(
  subscribePublicLocale,
  readPublicLocaleCookie,
  () => serverLocale,
)

export default function PublicLanguageToggle({ locale }: { locale: PublicLocale }) {
  const activeLocale = usePublicLocale(locale)
  return <GlobeLanguageMenu key={activeLocale} initialLocale={activeLocale} />
}
