import { readFile } from 'node:fs/promises'
import { expect, test } from 'bun:test'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
const [source, ...catalogSources] = await Promise.all([
  read('../app/(drawer)/creator-studio.tsx'),
  read('../../packages/i18n/catalogs/en.json'),
  read('../../packages/i18n/catalogs/zh.json'),
  read('../../packages/i18n/catalogs/tw.json'),
])
const catalogs = catalogSources.map((value) => JSON.parse(value))

test('Creator Studio localization catalogs have identical key coverage', () => {
  const [en, zh, tw] = catalogs
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  expect(Object.keys(tw).sort()).toEqual(Object.keys(en).sort())
})

test('every Creator Studio translation key resolves in all shipped catalogs', () => {
  const used = new Set(source.split("t('").slice(1).map((part) => part.split("'")[0]).filter((key) => key.startsWith('creator.')))
  expect(used.size).toBeGreaterThan(70)
  for (const key of used) for (const catalog of catalogs) expect(catalog[key]).toBeTruthy()
})

test('Creator Studio screen uses locale-aware date and currency formatting', () => {
  expect(source).toContain('useTranslation')
  expect(source).toContain('getLocaleTag(locale)')
  expect(source).toContain('new Intl.DateTimeFormat(localeTag')
  expect(source).toContain('new Intl.NumberFormat(localeTag')
  expect(source).not.toContain('creatorType === t[0]')
  expect(source).not.toMatch(/[一-龥]/)
  expect(source).not.toMatch(/(?:accessibilityLabel|placeholder|title|label)="[一-龥]/)
})
