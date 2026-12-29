import type { PublicLocale } from '../i18n/public-locale'

export type CreatorStudioCopyLocale = 'zh-CN' | 'en-US'

/**
 * The Creator Studio currently has reviewed source copy only for Simplified Chinese
 * and English. Keep the selected 53-locale preference intact while using an
 * explicit English fallback for locales without Creator Studio copy.
 */
export const resolveCreatorStudioCopyLocale = (locale: PublicLocale): CreatorStudioCopyLocale =>
  locale === 'zh' ? 'zh-CN' : 'en-US'
