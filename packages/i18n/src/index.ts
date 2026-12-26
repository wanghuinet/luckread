import manifest from './locales.json'

export type LocaleId = string
export type LocaleDirection = 'ltr' | 'rtl'
export type LocaleMetadata = {
  id: LocaleId
  label: string
  tag: string
  direction: LocaleDirection
}

export const LOCALE_MANIFEST: {
  schemaVersion: number
  defaultLocale: LocaleId
  rtlLocales: LocaleId[]
  locales: LocaleMetadata[]
} = manifest

const localeIds = new Set(LOCALE_MANIFEST.locales.map(({ id }) => id))
const localeById = new Map(LOCALE_MANIFEST.locales.map((locale) => [locale.id, locale]))

const aliases: Record<string, LocaleId> = {
  'zh-hant': 'tw',
  'zh-tw': 'tw',
  'zh-hans': 'zh',
  'zh-cn': 'zh',
  'nb-no': 'no',
  'no-no': 'no',
}

export const normalizeLocale = (value?: string | null): LocaleId => {
  const normalized = value?.trim().replace(/_/g, '-').toLowerCase()
  if (!normalized) return LOCALE_MANIFEST.defaultLocale
  const alias = aliases[normalized]
  if (alias) return alias
  const base = normalized.split('-')[0]
  return localeIds.has(base) ? base : LOCALE_MANIFEST.defaultLocale
}

export const getLocaleTag = (locale: LocaleId): string =>
  localeById.get(locale)?.tag ?? LOCALE_MANIFEST.locales[0].tag

export const isLocaleRtl = (locale: LocaleId): boolean =>
  localeById.get(locale)?.direction === 'rtl'

export const getLocaleDirection = (locale: LocaleId): LocaleDirection =>
  isLocaleRtl(locale) ? 'rtl' : 'ltr'

export const getLocaleMetadata = (locale: LocaleId): LocaleMetadata =>
  localeById.get(locale) ?? LOCALE_MANIFEST.locales[0]
