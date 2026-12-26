#!/usr/bin/env node
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const LOCALE_SOURCE = 'workers/W01-payload/src/app/(frontend)/i18n/public-locale.ts'
const REQUIRED_RTL = ['ar', 'fa', 'ur', 'he']
const CANONICAL_LOCALE_SOURCE = 'packages/i18n/locales.json'

export function validateLocaleSource(source, canonicalManifest = null, messageCatalogs = {}) {
  const errors = []
  const locales = Array.isArray(canonicalManifest?.locales) ? canonicalManifest.locales.map((item) => item.id) : []
  const registryLocales = source.includes('LOCALE_MANIFEST.locales.map') ? [...locales] : []

  if (!canonicalManifest || canonicalManifest.schemaVersion !== 1 || !Array.isArray(canonicalManifest.locales)) {
    errors.push('Canonical locale manifest (schemaVersion 1) was not provided')
  } else {
    if (canonicalManifest.defaultLocale !== 'en') errors.push('Canonical manifest default locale must be en')
    if (locales.length !== 53 || new Set(locales).size !== locales.length) errors.push('Canonical manifest must contain 53 unique locale IDs')
    if (canonicalManifest.rtlLocales?.join(',') !== REQUIRED_RTL.join(',')) errors.push('Canonical manifest RTL list must be ar, fa, ur, he')
    for (const item of canonicalManifest.locales) {
      if (!item.label || !item.tag || !['ltr', 'rtl'].includes(item.direction)) errors.push(`Canonical locale ${item.id} has incomplete label/tag/direction metadata`)
      if (item.direction === 'rtl' !== REQUIRED_RTL.includes(item.id)) errors.push(`Canonical locale ${item.id} has inconsistent direction metadata`)
    }
  }

  if (!source.includes("from '../../../../../../packages/i18n/src'")) errors.push('W01 must consume the shared locale runtime')
  if (!source.includes('export const PUBLIC_LOCALES = LOCALE_MANIFEST.locales.map')) errors.push('W01 public selector must derive from the canonical locale manifest')
  if (!source.includes('export const normalizePublicLocale = normalizeLocale')) errors.push('W01 must delegate locale normalization to the shared runtime')
  if (!source.includes('export const getPublicLocaleTag = getLocaleTag')) errors.push('W01 must delegate locale tags to the shared runtime')
  if (!source.includes('export const isPublicLocaleRtl = isLocaleRtl')) errors.push('W01 must delegate RTL detection to the shared runtime')

  const defaultLocale = canonicalManifest?.defaultLocale === 'en' ? 'en' : null
  if (defaultLocale !== 'en') errors.push('English must remain the default locale')
  const rtlLocales = canonicalManifest?.locales?.filter((item) => item.direction === 'rtl').map((item) => item.id) ?? []
  for (const locale of REQUIRED_RTL) if (!rtlLocales.includes(locale)) errors.push(`Required RTL locale ${locale} is missing`)

  const copyStart = source.indexOf('const copy: Partial<Record<PublicLocale, Copy>> = {')
  const copyEnd = copyStart >= 0 ? source.indexOf('\n}', copyStart) : -1
  const copySource = copyStart >= 0 && copyEnd >= 0 ? source.slice(copyStart, copyEnd) : ''
  const translatedLocales = [...copySource.matchAll(/^  ([a-z]{2,3}): {/gm)].map((match) => match[1])
  if (!copySource) errors.push('Public copy dictionary was not found')
  const messageCatalogLocales = Object.keys(messageCatalogs).filter((locale) => locales.includes(locale))
  const englishMessages = messageCatalogs.en ?? null
  const messageKeys = englishMessages ? Object.keys(englishMessages).sort() : []
  if (Object.keys(messageCatalogs).length && !englishMessages) errors.push('Shared message catalogs must include the English source catalog')
  for (const [locale, catalog] of Object.entries(messageCatalogs)) {
    if (!locales.includes(locale)) errors.push(`Message catalog ${locale} is not in the canonical locale manifest`)
    if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
      errors.push(`Message catalog ${locale} must be a JSON object`)
      continue
    }
    if (locale !== 'en' && JSON.stringify(Object.keys(catalog).sort()) !== JSON.stringify(messageKeys)) errors.push(`Message catalog ${locale} keys must match English`)
    for (const [key, value] of Object.entries(catalog)) if (typeof value !== 'string' || !value.trim()) errors.push(`Message catalog ${locale}:${key} must be a non-empty string`)
  }
  const missingCatalogLocales = locales.filter((locale) => !translatedLocales.includes(locale))

  return {
    ok: errors.length === 0,
    errors,
    locales,
    registryLocales,
    translatedLocales,
    messageCatalogLocales,
    rtlLocales,
    missingCatalogLocales,
    defaultLocale,
    coverage: {
      registered: locales.length,
      explicitCopyDictionaries: translatedLocales.length,\n      sharedMessageCatalogs: messageCatalogLocales.length,\n      sharedMessageCatalogPercent: locales.length ? Number((messageCatalogLocales.length / locales.length * 100).toFixed(2)) : 0,
      missingCopyDictionaries: missingCatalogLocales.length,
      percent: locales.length ? Number((translatedLocales.length / locales.length * 100).toFixed(2)) : 0,
    },
  }
}

async function main() {
  const args = process.argv.slice(2)
  const reportIndex = args.indexOf('--report')
  const reportPath = reportIndex >= 0 ? args[reportIndex + 1] : null
  const source = await readFile(resolve(ROOT, LOCALE_SOURCE), 'utf8')
  const canonicalManifest = JSON.parse(await readFile(resolve(ROOT, CANONICAL_LOCALE_SOURCE), 'utf8'))
  const catalogDirectory = resolve(ROOT, 'packages/i18n/catalogs')
  const catalogFiles = await readdir(catalogDirectory)
  const messageCatalogs = Object.fromEntries(await Promise.all(catalogFiles.filter((name) => name.endsWith('.json')).map(async (name) => [name.slice(0, -5), JSON.parse(await readFile(resolve(catalogDirectory, name), 'utf8'))])))
  const report = validateLocaleSource(source, canonicalManifest, messageCatalogs)
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: LOCALE_SOURCE,
    canonicalManifest: CANONICAL_LOCALE_SOURCE,
    status: report.ok ? 'valid-registry' : 'invalid-registry',
    ...report,
    note: 'Explicit copy-dictionary and shared message-catalog presence are structural coverage only. They do not certify translation quality or runtime route coverage. English fallback is never counted as a translated locale. ICU MessageFormat coverage is not yet implemented.',
  }

  if (reportPath) {
    const target = resolve(ROOT, reportPath)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, `${JSON.stringify(output, null, 2)}\n`)
    process.stdout.write(`Wrote i18n report: ${target}\n`)
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  if (!report.ok) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
