import en from '../catalogs/en.json'
import zh from '../catalogs/zh.json'
import tw from '../catalogs/tw.json'
import type { LocaleId } from './index'

export const MESSAGE_CATALOGS = {
  en,
  zh,
  tw,
} as const

export type MessageKey = keyof typeof en
export type MessageCatalogLocale = keyof typeof MESSAGE_CATALOGS

/**
 * Resolve a plain-text catalog message. Missing locale entries deliberately fall back
 * to English and are not counted as translated coverage. ICU-formatted messages must
 * be routed through the approved FormatJS formatter when that dependency is adopted;
 * this function intentionally does not implement a partial MessageFormat parser.
 */
export const getMessage = (locale: LocaleId, key: MessageKey): string => {
  const catalog = MESSAGE_CATALOGS[locale as MessageCatalogLocale] as
    | Record<MessageKey, string>
    | undefined
  return catalog?.[key] ?? en[key]
}

export const getMessageCatalogCoverage = (): {
  translatedLocales: MessageCatalogLocale[]
  registeredLocales: number
} => ({
  translatedLocales: Object.keys(MESSAGE_CATALOGS) as MessageCatalogLocale[],
  registeredLocales: 53,
})
