import { readFile } from 'node:fs/promises'
import { expect, test } from 'bun:test'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
const catalogs = await Promise.all([
  read('../../packages/i18n/catalogs/en.json'),
  read('../../packages/i18n/catalogs/zh.json'),
  read('../../packages/i18n/catalogs/tw.json'),
]).then((values) => values.map((value) => JSON.parse(value)))
const feedItem = await read('../components/FeedItem.tsx')

test('Native App feed catalogs have identical key coverage', () => {
  const [en, zh, tw] = catalogs
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  expect(Object.keys(tw).sort()).toEqual(Object.keys(en).sort())
})

test('all Native App feed translation calls resolve in English, Simplified Chinese, and Traditional Chinese', () => {
  const usedKeys = new Set(
    [...feedItem.matchAll(/\\bt\\('([^']+)'\\)/g)].map((match) => match[1])
      .filter((key) => key.startsWith('feed.') || key.startsWith('post.') || key === 'common.cancel'),
  )
  expect(usedKeys.size).toBeGreaterThan(0)
  for (const key of usedKeys) {
    for (const catalog of catalogs) expect(catalog[key]).toBeTruthy()
  }
})

test('Native App feed cards and media controls contain no hard-coded Chinese UI copy', () => {
  expect(feedItem).not.toMatch(/[\\u4e00-\\u9fff]/)
  expect(feedItem).toContain('useTranslation')
})
