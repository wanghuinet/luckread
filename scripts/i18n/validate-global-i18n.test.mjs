import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { validateLocaleSource } from './validate-global-i18n.mjs'

const sourcePath = resolve('workers/W01-payload/src/app/(frontend)/i18n/public-locale.ts')

test('public locale registry is synchronized, English-first, and includes required RTL locales', async () => {
  const source = await readFile(sourcePath, 'utf8')
  const report = validateLocaleSource(source)

  assert.equal(report.ok, true, report.errors.join('\n'))
  assert.equal(report.locales.length, 53)
  assert.equal(report.registryLocales.length, 53)
  assert.equal(report.defaultLocale, 'en')
  assert.deepEqual(report.rtlLocales.sort(), ['ar', 'fa', 'he', 'ur'])
})

test('coverage report does not count English fallback as translated resources', async () => {
  const source = await readFile(sourcePath, 'utf8')
  const report = validateLocaleSource(source)

  assert.equal(report.translatedLocales.includes('en'), true)
  assert.equal(report.coverage.explicitCopyDictionaries, report.translatedLocales.length)
  assert.equal(report.coverage.missingCopyDictionaries, 53 - report.translatedLocales.length)
  assert.equal(report.missingCatalogLocales.includes('es'), true)
})

test('validator rejects a broken registry', async () => {
  const source = await readFile(sourcePath, 'utf8')
  const broken = source.replace("if (!normalized) return 'en'", "if (!normalized) return 'zh'")
  const report = validateLocaleSource(broken)

  assert.equal(report.ok, false)
  assert.ok(report.errors.some((error) => error.includes('English must remain the default locale')))
})
