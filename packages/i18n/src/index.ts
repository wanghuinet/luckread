import manifest from '../locales.json'

export type LocaleId =
  | 'en' | 'zh' | 'tw' | 'es' | 'fr' | 'de' | 'pt' | 'ja' | 'ko' | 'ar' | 'hi' | 'id'
  | 'tr' | 'ru' | 'vi' | 'it' | 'pl' | 'nl' | 'th' | 'fa' | 'bn' | 'ur' | 'ms' | 'fil'
  | 'sv' | 'no' | 'he' | 'el' | 'sq' | 'az' | 'bg' | 'my' | 'km' | 'ca' | 'ceb' | 'hr'
  | 'cs' | 'da' | 'et' | 'fi' | 'hu' | 'is' | 'ga' | 'jv' | 'kk' | 'lv' | 'lt' | 'ro'
  | 'sk' | 'sl' | 'sw' | 'uk' | 'uz'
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
} = manifest as unknown as {
  schemaVersion: number
  defaultLocale: LocaleId
  rtlLocales: LocaleId[]
  locales: LocaleMetadata[]
}

const localeIds = new Set<string>(LOCALE_MANIFEST.locales.map(({ id }) => id))
const localeById = new Map<string, LocaleMetadata>(LOCALE_MANIFEST.locales.map((locale) => [locale.id, locale]))
const localeByTag = new Map<string, LocaleId>(LOCALE_MANIFEST.locales.map(({ id, tag }) => [tag.toLowerCase(), id]))

const aliases: Record<string, LocaleId> = {
  'zh-hant': 'tw',
  'zh-hant-tw': 'tw',
  'zh-tw': 'tw',
  'zh-hans': 'zh',
  'zh-hans-cn': 'zh',
  'zh-cn': 'zh',
  'nb': 'no',
  'nb-no': 'no',
  'no-no': 'no',
}

/** Normalize a BCP 47 language tag or product locale ID to the canonical product ID. */
export const normalizeLocale = (value?: string | null): LocaleId => {
  const normalized = value?.trim().replace(/_/g, '-').toLowerCase()
  if (!normalized) return LOCALE_MANIFEST.defaultLocale

  const alias = aliases[normalized]
  if (alias) return alias

  const subtags = normalized.split('-')
  if (subtags[0] === 'zh' && subtags.includes('hant')) return 'tw'
  if (subtags[0] === 'zh' && subtags.includes('hans')) return 'zh'

  const exactTag = localeByTag.get(normalized)
  if (exactTag) return exactTag

  const base = normalized.split('-')[0]
  return localeIds.has(base) ? (base as LocaleId) : LOCALE_MANIFEST.defaultLocale
}

export const getLocaleTag = (locale: LocaleId): string =>
  localeById.get(locale)?.tag ?? localeById.get(LOCALE_MANIFEST.defaultLocale)!.tag

export const isLocaleRtl = (locale: LocaleId): boolean =>
  localeById.get(locale)?.direction === 'rtl'

export const getLocaleDirection = (locale: LocaleId): LocaleDirection =>
  isLocaleRtl(locale) ? 'rtl' : 'ltr'

export const getLocaleMetadata = (locale: LocaleId): LocaleMetadata =>
  localeById.get(locale) ?? localeById.get(LOCALE_MANIFEST.defaultLocale)!

export { getBrandTagline } from './brand-taglines'
export { getMessage, getMessageCatalogCoverage, MESSAGE_CATALOGS } from './catalogs'
export type { MessageCatalogLocale, MessageKey } from './catalogs'
