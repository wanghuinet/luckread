import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { validateLocaleSource } from './validate-global-i18n.mjs'

const sourcePath = resolve('workers/W01-payload/src/app/(frontend)/i18n/public-locale.ts')
const manifestPath = resolve('packages/i18n/locales.json')

test('public locale registry is synchronized, English-first, and includes required RTL locales', async () => {
  const source = await readFile(sourcePath, 'utf8')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const report = validateLocaleSource(source, manifest)

  assert.equal(report.ok, true, report.errors.join('\n'))
  assert.equal(report.locales.length, 53)
  assert.equal(report.registryLocales.length, 53)
  assert.equal(report.defaultLocale, 'en')
  assert.deepEqual(report.rtlLocales.sort(), ['ar', 'fa', 'he', 'ur'])
})

test('coverage report does not count English fallback as translated resources', async () => {
  const source = await readFile(sourcePath, 'utf8')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const report = validateLocaleSource(source, manifest)

  assert.equal(report.translatedLocales.includes('en'), true)
  assert.equal(report.coverage.explicitCopyDictionaries, report.translatedLocales.length)
  assert.equal(report.coverage.missingCopyDictionaries, 53 - report.translatedLocales.length)
  assert.equal(report.missingCatalogLocales.includes('es'), true)
})

test('canonical manifest defines 53 display labels, BCP 47 tags, and direction metadata', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.defaultLocale, 'en')
  assert.equal(manifest.locales.length, 53)
  assert.equal(new Set(manifest.locales.map((item) => item.id)).size, 53)
  assert.deepEqual(manifest.locales.filter((item) => item.direction === 'rtl').map((item) => item.id), ['ar', 'fa', 'ur', 'he'])
  assert.equal(manifest.locales.find((item) => item.id === 'tw').tag, 'zh-TW')
  assert.equal(manifest.locales.find((item) => item.id === 'no').tag, 'nb-NO')
})

test('validator rejects a broken registry', async () => {
  const source = await readFile(sourcePath, 'utf8')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const brokenManifest = { ...manifest, defaultLocale: 'zh' }
  const report = validateLocaleSource(source, brokenManifest)

  assert.equal(report.ok, false)
  assert.ok(report.errors.some((error) => error.includes('English must remain the default locale')))
})


test('shared runtime handles canonical regional tags and RTL metadata', async () => {
  const runtime = await readFile(resolve('packages/i18n/src/index.ts'), 'utf8')
  assert.match(runtime, /'zh-hant-tw': 'tw'/)
  assert.match(runtime, /subtags\.includes\('hant'\)/)
  assert.match(runtime, /subtags\.includes\('hans'\)/)
  assert.match(runtime, /'zh-hans-cn': 'zh'/)
  assert.match(runtime, /'nb-no': 'no'/)
  assert.match(runtime, /localeByTag\.get\(normalized\)/)
  assert.match(runtime, /export const getLocaleDirection/)
  assert.match(runtime, /export const getLocaleMetadata/)
  assert.match(runtime, /export type LocaleId =/)
})

test('Expo adapter consumes the shared runtime and reads the device language tag', async () => {
  const adapter = await readFile(resolve('app/lib/i18n/locale.ts'), 'utf8')
  assert.match(adapter, /from 'expo-localization'/)
  assert.match(adapter, /from '\.\.\/\.\.\/\.\.\/packages\/i18n\/src'/)
  assert.match(adapter, /normalizeLocale\(getLocales\(\)\[0\]\?\.languageTag\)/)
})


test('shared message catalogs have matching keys and explicit locale coverage', async () => {
  const { readFile } = await import('node:fs/promises')
  const root = resolve('.')
  const english = JSON.parse(await readFile(resolve(root, 'packages/i18n/catalogs/en.json'), 'utf8'))
  const catalogs = ['zh', 'tw']
  assert.ok(Object.keys(english).length > 0)
  for (const locale of catalogs) {
    const catalog = JSON.parse(await readFile(resolve(root, `packages/i18n/catalogs/${locale}.json`), 'utf8'))
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(english).sort(), `${locale} catalog keys must match English`)
    for (const [key, value] of Object.entries(catalog)) {
      assert.equal(typeof value, 'string', `${locale}:${key} must be a string`)
      assert.ok(value.trim().length > 0, `${locale}:${key} must not be empty`)
    }
  }
  const runtime = await readFile(resolve(root, 'packages/i18n/src/catalogs.ts'), 'utf8')
  assert.match(runtime, /export const getMessage/)
  assert.match(runtime, /return catalog\?\.\[key\] \?\? en\[key\]/)
  assert.match(runtime, /does not implement a partial MessageFormat parser/)
})


test('W01 language menu uses shared localized accessibility messages', async () => {
  const menu = await readFile(resolve('workers/W01-payload/src/app/(frontend)/i18n/GlobeLanguageMenu.tsx'), 'utf8')
  const localeModule = await readFile(resolve('workers/W01-payload/src/app/(frontend)/i18n/public-locale.ts'), 'utf8')
  assert.match(menu, /getPublicMessage\(selectedLanguage, 'common\.chooseLanguage'\)/)
  assert.match(menu, /getPublicMessage\(selectedLanguage, 'common\.languageMenuLabel'\)/)
  assert.match(localeModule, /getPublicMessage = \(locale: PublicLocale, key: MessageKey\)/)
})

test('Neon translation index stores R2 artifact metadata, never translated payload text', async () => {
  const schema = await readFile(resolve('contracts/database/W03-CONTENT-TRANSLATIONS-NEON-SCHEMA-v1.0.md'), 'utf8')
  for (const field of ['artifact_object_key', 'artifact_content_type', 'artifact_size_bytes', 'artifact_sha256']) {
    assert.ok(schema.includes(field), `missing R2 artifact metadata field: ${field}`)
  }
  assert.doesNotMatch(schema, /^\s*translated_(?:title|body)\s+TEXT\b/m)
  assert.ok(schema.includes('Translated title/body are not columns in Neon'))
})


test('notification preferences page uses shared catalog messages with explicit English fallback', async () => {
  const page = await readFile(resolve('workers/W01-payload/src/app/(twitter-clone)/me/notification-preferences/page.tsx'), 'utf8')
  assert.ok(page.includes("getPublicMessage(locale, 'notifications.title')"))
  assert.ok(page.includes("getPublicMessage(locale, 'notifications.loginMessage')"))
  assert.doesNotMatch(page, /locale === 'en' \? \{/)
  assert.doesNotMatch(page, /: locale === 'tw' \? \{/)
  const english = JSON.parse(await readFile(resolve('packages/i18n/catalogs/en.json'), 'utf8'))
  const simplified = JSON.parse(await readFile(resolve('packages/i18n/catalogs/zh.json'), 'utf8'))
  const traditional = JSON.parse(await readFile(resolve('packages/i18n/catalogs/tw.json'), 'utf8'))
  for (const key of Object.keys(english).filter((key) => key.startsWith('notifications.'))) {
    assert.equal(typeof simplified[key], 'string', `zh:${key} must be translated`)
    assert.equal(typeof traditional[key], 'string', `tw:${key} must be translated`)
    assert.ok(simplified[key].trim().length > 0)
    assert.ok(traditional[key].trim().length > 0)
  }
})


test('signed-in display language selection persists through W02 and keeps anonymous cookie fallback', async () => {
  const menu = await readFile(resolve('workers/W01-payload/src/app/(frontend)/i18n/GlobeLanguageMenu.tsx'), 'utf8')
  assert.ok(menu.includes("https://sso.luckread.com/v1/users/me"))
  assert.ok(menu.includes("credentials: 'include'"))
  assert.ok(menu.includes("'If-Match': etag"))
  assert.ok(menu.includes("locale: getPublicLocaleTag(language.value)"))
  assert.ok(menu.includes("current.status === 401"))
  assert.ok(menu.includes("canSyncAccount"))
  assert.ok(menu.includes("['luckread.com', 'www.luckread.com', 'mp.luckread.com']"))
  assert.ok(menu.includes("if (!canSyncAccount)"))
  assert.ok(menu.includes("luckread-ui-locale="))
  assert.ok(menu.includes("saved.status === 412"))
})

test('profile language selector is restricted to the canonical 53-locale registry', async () => {
  const page = await readFile(resolve('workers/W01-payload/src/app/(twitter-clone)/me/profile/page.tsx'), 'utf8')
  assert.ok(page.includes('PUBLIC_LOCALES.map'))
  assert.ok(page.includes('normalizePublicLocale(profile.locale)'))
  assert.ok(page.includes('getPublicLocaleTag(event.target.value as PublicLocale)'))
  assert.doesNotMatch(page, /value=\{profile\.locale \?\? ''\} onChange=/)
})


test('preference persistence admission keeps UI locale separate from content and translation preferences', async () => {
  const contract = await readFile(resolve('docs/architecture/GLOBAL-I18N-CONTRACT.md'), 'utf8')
  assert.ok(contract.includes('W02 self-profile contract'))
  assert.ok(contract.includes('Better Auth `user.locale`'))
  assert.ok(contract.includes('Content languages (multi-select)'))
  assert.ok(contract.includes('Automatic translation enabled'))
  assert.ok(contract.includes('Preferred/native reading language'))
  assert.ok(contract.includes('Per-language translation exclusions'))
  assert.ok(contract.includes('**Not admitted**'))
  assert.ok(contract.includes('Product default remains OFF'))
  assert.ok(contract.includes('W03 owns translation execution and artifacts, not user preference authority'))
  assert.ok(contract.includes('A proposed `/v1/me/preferences` path'))
})
