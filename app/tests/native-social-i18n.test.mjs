import { readFile } from 'node:fs/promises'
import { expect, test } from 'bun:test'

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
const files = [
  '../components/Comments.tsx',
  '../components/SocialPoll.tsx',
  '../components/PostThreadComposer.tsx',
]
const sources = await Promise.all(files.map(read))
const catalogs = await Promise.all([
  read('../../packages/i18n/catalogs/en.json'),
  read('../../packages/i18n/catalogs/zh.json'),
  read('../../packages/i18n/catalogs/tw.json'),
]).then((values) => values.map((value) => JSON.parse(value)))

test('Native comments, polls, and thread composer catalogs have identical key coverage', () => {
  const [en, zh, tw] = catalogs
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  expect(Object.keys(tw).sort()).toEqual(Object.keys(en).sort())
})

test('all comments, poll, and thread translation keys resolve in the three shipped catalogs', () => {
  const usedKeys = new Set(
    sources.flatMap((source) => [...source.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]))
      .filter((key) => key.startsWith('comments.') || key.startsWith('poll.') || key.startsWith('thread.')),
  )
  expect(usedKeys.size).toBeGreaterThan(60)
  for (const key of usedKeys) {
    for (const catalog of catalogs) expect(catalog[key]).toBeTruthy()
  }
})

test('Native comments, polls, and thread composer contain no hard-coded Chinese UI copy', () => {
  for (const source of sources) {
    expect(source).not.toMatch(/[\u4e00-\u9fff]/)
    expect(source).toContain('useTranslation')
  }
})
