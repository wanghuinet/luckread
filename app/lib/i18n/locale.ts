import { getLocales } from 'expo-localization'
import {
  getLocaleDirection,
  getLocaleMetadata,
  getLocaleTag,
  isLocaleRtl,
  LOCALE_MANIFEST,
  normalizeLocale,
  type LocaleId,
} from '../../../packages/i18n/src'

export {
  getLocaleDirection,
  getLocaleMetadata,
  getLocaleTag,
  isLocaleRtl,
  LOCALE_MANIFEST,
  normalizeLocale,
}
export type { LocaleId }

export const getDeviceLocale = (): LocaleId =>
  normalizeLocale(getLocales()[0]?.languageTag)
