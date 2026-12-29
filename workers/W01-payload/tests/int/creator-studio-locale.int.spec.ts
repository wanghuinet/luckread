import { describe, expect, it } from 'vitest'

import {
  LOCALE_MANIFEST,
  normalizePublicLocale,
} from '../../src/app/(frontend)/i18n/public-locale'
import { resolveCreatorStudioCopyLocale } from '../../src/app/(frontend)/creator-center/creator-studio-locale'

describe('Creator Studio locale preference', () => {
  it('preserves each canonical locale while choosing only an available copy fallback', () => {
    expect(LOCALE_MANIFEST.locales).toHaveLength(53)

    for (const metadata of LOCALE_MANIFEST.locales) {
      const selectedLocale = normalizePublicLocale(metadata.tag)
      expect(selectedLocale).toBe(metadata.id)
      expect(resolveCreatorStudioCopyLocale(selectedLocale)).toBe(
        metadata.id === 'zh' ? 'zh-CN' : 'en-US',
      )
    }
  })

  it('keeps the selected locale in the language menu and labels fallback copy honestly', async () => {
    const { readFile } = await import('node:fs/promises')
    const { resolve } = await import('node:path')
    const read = (path: string) => readFile(resolve(process.cwd(), path), 'utf8')

    const creatorHome = await read('src/app/(twitter-clone)/CreatorDomainHome.tsx')
    const creatorPage = await read('src/app/(frontend)/creator-center/page.tsx')
    const creatorStudio = await read('src/app/(frontend)/creator-center/CreatorStudio.tsx')
    const languageToggle = await read('src/app/(frontend)/creator-center/CreatorLanguageToggle.tsx')

    expect(creatorHome).toContain('const locale = normalizePublicLocale(localeCookie)')
    expect(creatorPage).toContain('const locale = normalizePublicLocale(localeCookie)')
    expect(creatorHome).toContain('<CreatorLanguageToggle locale={locale} />')
    expect(creatorStudio).toContain('<CreatorLanguageToggle locale={locale} />')
    expect(creatorStudio).toContain('lang={copyLocale}')
    expect(languageToggle).toContain('<GlobeLanguageMenu initialLocale={locale} />')
  })
})
