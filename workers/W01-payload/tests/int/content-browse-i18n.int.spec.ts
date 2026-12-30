import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const catalog = (path: string) => JSON.parse(read(path)) as Record<string, string>

describe('ContentBrowsePage shared locale catalogs', () => {
  const page = read('src/app/(frontend)/content/ContentBrowsePage.tsx')
  const catalogs = [
    catalog('../../packages/i18n/catalogs/en.json'),
    catalog('../../packages/i18n/catalogs/zh.json'),
    catalog('../../packages/i18n/catalogs/tw.json'),
  ]
  const keys = [
    'content.browse.eyebrow',
    'content.browse.title',
    'content.browse.description',
    'content.browse.typeAria',
    'content.browse.tabAll',
    'content.browse.tabArticles',
    'content.browse.tabPosts',
    'content.browse.tabVideos',
    'content.browse.loading',
    'content.browse.loadingAria',
    'content.browse.error',
    'content.browse.retry',
    'content.browse.emptyAll',
    'content.browse.emptyArticle',
    'content.browse.emptyPost',
    'content.browse.emptyVideo',
    'content.browse.firstPublish',
    'content.browse.published',
    'content.browse.open',
    'content.browse.more',
    'content.browse.cover',
    'content.browse.listAria',
    'content.browse.summary',
    'content.browse.startCreating',
  ]

  it('uses the shared public locale resolver for all browse-page copy', () => {
    expect(page).toContain("import { getPublicLocaleTag, getPublicMessage, type PublicLocale } from '../i18n/public-locale'")
    for (const key of keys) expect(page).toContain("getPublicMessage(locale, '" + key + "')")
    expect(page).not.toMatch(/locale\\s*===\\s*['"](?:en|tw|zh)['"]/)
    expect(page).not.toContain('No public content yet.')
    expect(page).not.toContain('目前還沒有公開內容')
    expect(page).not.toContain('还没有公开内容')
    expect(page).toContain('copy.content.empty[contentType]')
  })

  it('provides matching English, Simplified Chinese, and Traditional Chinese translations', () => {
    for (const key of keys) {
      for (const messages of catalogs) expect(messages[key]).toBeTruthy()
    }
    expect(catalogs[0]['content.browse.title']).toBe('Discover content')
    expect(catalogs[1]['content.browse.title']).toBe('发现内容')
    expect(catalogs[2]['content.browse.title']).toBe('探索內容')
  })

  it('formats dates using the shared locale manifest rather than local language branches', () => {
    expect(page).toContain('const dateLocale = (locale: PublicLocale) => getPublicLocaleTag(locale)')
    expect(page).toContain('toLocaleDateString(dateLocale(locale))')
    expect(page).not.toContain("locale === 'en' ? 'en-US'")
    expect(page).not.toContain("locale === 'tw' ? 'zh-TW'")
  })

  it('preserves the existing public list endpoint, anonymous access, filters, and cursor pagination', () => {
    expect(page).toContain("fetchJson<ContentApiResponse>('/api/v1/contents?' + params.toString()")
    expect(page).toContain("credentials: 'omit'")
    expect(page).toContain("cache: 'no-store'")
    expect(page).toContain("const params = new URLSearchParams({ limit: '18' })")
    expect(page).toContain("if (cursor) params.set('cursor', cursor)")
    expect(page).toContain("if (selectedType !== 'all') params.set('type', selectedType)")
    expect(page).toContain('await load(page.nextCursor, contentType, contentLoadError)')
    expect(page).toContain('new IntersectionObserver(')
    expect(page).toContain('data-testid="content-browse-load-more-sentinel"')
    expect(page).toContain('const href = buildPublicContentHref(item)')
    expect(page).toContain('presentation="x-timeline"')
    expect(page).toContain('<ArticleSummaryPreview')
    expect(page).toContain('data-umami-event="content-open"')
  })
})
