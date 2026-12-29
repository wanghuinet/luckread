import taglines from '../brand-taglines.json'
import type { LocaleId } from './index'

const BRAND_TAGLINES = taglines as Record<LocaleId, string>

/** Return the approved LuckRead brand tagline in the selected interface locale. Explicit entries are required for every registered locale. */
export const getBrandTagline = (locale: LocaleId): string =>
  BRAND_TAGLINES[locale] ?? BRAND_TAGLINES.en
