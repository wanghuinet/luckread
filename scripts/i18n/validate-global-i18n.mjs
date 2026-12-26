#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const LOCALE_SOURCE = 'workers/W01-payload/src/app/(frontend)/i18n/public-locale.ts'
const REQUIRED_RTL = ['ar', 'fa', 'ur', 'he']

export function validateLocaleSource(source) {
  const errors = []
  const typeMatch = source.match(/export type PublicLocale = ([^\n]+)/)
  if (!typeMatch) {
    return { ok: false, errors: ['PublicLocale type declaration was not found'], locales: [], registryLocales: [], translatedLocales: [], rtlLocales: [], missingCatalogLocales: [], defaultLocale: null }
  }

  const locales = typeMatch[1].split('|').map((value) => value.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
  const registryStart = source.indexOf('export const PUBLIC_LOCALES')
  const registryEnd = source.indexOf('\n]', registryStart)
  const registrySource = registryStart >= 0 && registryEnd >= 0 ? source.slice(registryStart, registryEnd) : ''
  const registryLocales = [...registrySource.matchAll(/\{\s*value:\s*'([a-z]{2,3})'/g)].map((match) => match[1])

  if (!registrySource) errors.push('PUBLIC_LOCALES registry array was not found')
  if (locales.length !== 53) errors.push(`Expected 53 locale IDs in PublicLocale type; found ${locales.length}`)
  if (registryLocales.length !== 53) errors.push(`Expected 53 locale entries in PUBLIC_LOCALES; found ${registryLocales.length}`)
  if (new Set(locales).size !== locales.length) errors.push('PublicLocale contains duplicate IDs')
  if (new Set(registryLocales).size !== registryLocales.length) errors.push('PUBLIC_LOCALES contains duplicate IDs')

  const typeSet = new Set(locales)
  const registrySet = new Set(registryLocales)
  for (const locale of locales) if (!registrySet.has(locale)) errors.push(`Locale ${locale} is missing from PUBLIC_LOCALES`)
  for (const locale of registryLocales) if (!typeSet.has(locale)) errors.push(`Registry locale ${locale} is missing from PublicLocale type`)

  const defaultLocale = source.includes("if (!normalized) return 'en'") ? 'en' : null
  if (defaultLocale !== 'en') errors.push('English must remain the default locale')

  const rtlMatch = source.match(/export const isPublicLocaleRtl = \(locale: PublicLocale\): boolean => ([^\n]+)/)
  const rtlLocales = rtlMatch ? [...rtlMatch[1].matchAll(/locale === '([a-z]{2,3})'/g)].map((match) => match[1]) : []
  if (!rtlMatch) errors.push('RTL locale predicate was not found')
  for (const locale of REQUIRED_RTL) if (!rtlLocales.includes(locale)) errors.push(`Required RTL locale ${locale} is missing`)
  for (const locale of rtlLocales) if (!REQUIRED_RTL.includes(locale)) errors.push(`Unexpected RTL locale ${locale}; review the contract`)

  const copyMatch = source.match(/const copy: Partial<Record<PublicLocale, Copy>> = \{([\s\S]*?)\n\}/)
  const translatedLocales = copyMatch ? [...copyMatch[1].matchAll(/^  ([a-z]{2,3}): \{/gm)].map((match) => match[1]) : []
  if (!copyMatch) errors.push('Public copy dictionary was not found')
  const missingCatalogLocales = locales.filter((locale) => !translatedLocales.includes(locale))

  return {
    ok: errors.length === 0,
    errors,
    locales,
    registryLocales,
    translatedLocales,
    rtlLocales,
    missingCatalogLocales,
    defaultLocale,
    coverage: {
      registered: locales.length,
      explicitCopyDictionaries: translatedLocales.length,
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
  const report = validateLocaleSource(source)
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: LOCALE_SOURCE,
    status: report.ok ? 'valid-registry' : 'invalid-registry',
    ...report,
    note: 'Explicit copy-dictionary presence is structural coverage only. It does not certify translation quality or runtime route coverage. English fallback is never counted as a translated locale.',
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
