'use client'

import GlobeLanguageMenu from '../i18n/GlobeLanguageMenu'
import type { PublicLocale } from '../i18n/public-locale'

export default function CreatorLanguageToggle({ locale }: { locale: PublicLocale }) {
  return <GlobeLanguageMenu initialLocale={locale} />
}
