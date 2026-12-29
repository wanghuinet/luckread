import { readFile } from 'node:fs/promises'
import { expect, test } from 'bun:test'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
const catalogs = await Promise.all([
  read('../../packages/i18n/catalogs/en.json'),
  read('../../packages/i18n/catalogs/zh.json'),
  read('../../packages/i18n/catalogs/tw.json'),
]).then((values) => values.map((value) => JSON.parse(value)))

const authUiFiles = [
  '../app/register.tsx',
  '../app/login.tsx',
  '../app/forgot-password.tsx',
  '../app/verify-email.tsx',
  '../components/auth/LoginTurnstile.tsx',
  '../components/auth/LoginTurnstile.native.tsx',
  '../components/auth/LoginTurnstile.web.tsx',
  '../components/auth/RegistrationTurnstile.tsx',
  '../components/auth/RegistrationTurnstile.native.tsx',
  '../components/auth/RegistrationTurnstile.web.tsx',
]

test('Native App auth UI catalogs have identical key coverage', () => {
  const [en, zh, tw] = catalogs
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  expect(Object.keys(tw).sort()).toEqual(Object.keys(en).sort())
})

test('all Native App auth UI translation calls resolve in English, Simplified Chinese, and Traditional Chinese', async () => {
  const sources = await Promise.all(authUiFiles.map(read))
  const usedKeys = new Set(
    sources.flatMap((source) => [...source.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]))
      .filter((key) => key.startsWith('auth.')),
  )

  expect(usedKeys.size).toBeGreaterThan(0)
  for (const key of usedKeys) {
    for (const catalog of catalogs) expect(catalog[key]).toBeTruthy()
  }
})

test('Native App auth UI has no hard-coded Chinese copy outside catalogs', async () => {
  const sources = await Promise.all(authUiFiles.map(read))
  for (const source of sources) {
    expect(source).not.toMatch(/[\u4e00-\u9fff]/)
    expect(source).toContain('useTranslation')
  }
})
