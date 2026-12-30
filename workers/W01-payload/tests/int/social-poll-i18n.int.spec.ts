import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const readCatalog = (path: string) => JSON.parse(read(path)) as Record<string, string>

describe('SocialPoll shared public locale catalogs', () => {
  const component = read('src/app/(frontend)/components/reuse/SocialPoll.tsx')
  const english = readCatalog('../../packages/i18n/catalogs/en.json')
  const simplifiedChinese = readCatalog('../../packages/i18n/catalogs/zh.json')
  const traditionalChinese = readCatalog('../../packages/i18n/catalogs/tw.json')
  const keys = [
    'social.poll.title',
    'social.poll.vote',
    'social.poll.voting',
    'social.poll.votes',
    'social.poll.choose',
    'social.poll.closed',
    'social.poll.ends',
    'social.poll.login',
    'social.poll.failed',
    'social.poll.retry',
    'social.poll.unavailable',
    'social.poll.loading',
    'social.poll.voteFailed',
  ]

  it('keeps the poll message key list unique and complete', () => {
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toHaveLength(13)
  })

  it('resolves every poll UI message through the shared public locale catalog', () => {
    expect(component).toContain("import { getPublicLocaleTag, getPublicMessage, type PublicLocale } from '../../i18n/public-locale'")
    for (const key of keys) expect(component).toContain("getPublicMessage(locale, '" + key + "')")
    expect(component).not.toMatch(/locale\s*===\s*['"](?:en|tw)['"]/)
    expect(component).not.toContain('Loading poll…')
    expect(component).not.toContain('正在加载投票')
    expect(component).not.toContain('載入投票中')
  })

  it('provides matching English, Simplified Chinese, and Traditional Chinese keys', () => {
    for (const key of keys) {
      expect(english[key]).toBeTruthy()
      expect(simplifiedChinese[key]).toBeTruthy()
      expect(traditionalChinese[key]).toBeTruthy()
    }
  })

  it('keeps date and number formatting aligned with the selected locale manifest', () => {
    expect(component).toContain('const dateLocale = getPublicLocaleTag(locale)')
    expect(component).toContain('toLocaleString(dateLocale)')
    expect(component).not.toContain("locale === 'en' ? 'en-US'")
  })

  it('preserves the existing read, vote, login redirect, and idempotency behavior', () => {
    expect(component).toContain("'/api/v1/contents/' + encodeURIComponent(contentId) + '/poll'")
    expect(component).toContain("'/api/v1/contents/' + encodeURIComponent(contentId) + '/poll/votes'")
    expect(component).toContain("if (response.status === 401)")
    expect(component).toContain("'/login?returnTo=' + encodeURIComponent(returnTo)")
    expect(component).toContain("'Idempotency-Key': 'social-poll-vote:' + contentId + ':' + crypto.randomUUID()")
    expect(component).toContain('body: JSON.stringify({ optionId: selectedOptionId })')
    expect(component).toContain('const showResults = Boolean(poll.viewerOptionId || poll.closed)')
  })
})
