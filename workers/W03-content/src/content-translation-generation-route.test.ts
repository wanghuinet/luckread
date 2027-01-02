import { describe, expect, it, vi } from 'vitest'
import { createW03ContentWorker } from './index.js'
import type { ContentTranslationMetadata } from './content-translation-metadata-store-postgres.js'

const sourceRow = {
  id: 'content_public_1',
  content_type: 'article',
  owner_user_id: 'owner_1',
  creator_id: 'creator_1',
  ip_id: null,
  state: 'PUBLISHED',
  scheduled_at: null,
  access_mode: 'PUBLIC',
  version: 4,
  revision: 2,
  slug: 'public-article',
  title: 'Public article',
  body_ref: 'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
  media_refs_json: '[]',
  cover_ref: null,
  etag: 'W/"4"',
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-02T00:00:00.000Z',
}

const headers = {
  'content-type': 'application/json',
  'Idempotency-Key': 'translation-request-1',
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
  'X-LuckRead-Correlation-Id': 'translation-generation-test',
  'X-LuckRead-Principal-User-Id': 'reader_1',
  'X-LuckRead-Principal-Layer': 'L2',
}

describe('W03 manual translation generation HTTP route', () => {
  it('generates from the canonical authorized source using explicitly selected languages', async () => {
    const writeArtifact = vi.fn(async (_key: string, json: string) => {
      const bytes = new TextEncoder().encode(json)
      return { bytes, contentType: 'application/json; charset=utf-8', sha256: 'a'.repeat(64) }
    })
    const providerTranslate = vi.fn(async () => ({ title: 'Article public', body: 'Corps traduit' }))
    const listPublishedMembersOnlyBodyReferences = vi.fn(async () => [])
    const worker = createW03ContentWorker({
      contentDetailReadStoreProvider: () => ({ getContent: async () => ({ ...sourceRow }) } as never),
      contentContextReadStoreProvider: () => ({ listPublishedMembersOnlyBodyReferences } as never),
      contentTranslationReadRuntimeProvider: () => ({
        storage: {
          readCanonicalSourceBody: vi.fn(async () => 'Original body'),
          readArtifact: vi.fn(),
          writeArtifact,
        },
        budget: {
          checkIdempotency: vi.fn(async () => {}),
          reserve: vi.fn(async ({ principalUserId }: { principalUserId: string }) => ({ requestId: 'budget-route-1', principalUserId, usageDay: '2026-12-27', reservedCalls: 22 })),
          settle: vi.fn(async () => {}),
        },
        metadata: {
          findCandidate: vi.fn(async () => null),
          get: vi.fn(async () => null),
          insertReady: vi.fn(async (record: ContentTranslationMetadata) => record),
        },
        providerIdentity: { id: 'cloudflare-workers-ai', model: '@cf/meta/m2m100-1.2b' },
        provider: {
          id: 'cloudflare-workers-ai',
          model: '@cf/meta/m2m100-1.2b',
          translate: providerTranslate,
        },
        withIdentityLock: async (_identity: unknown, work: () => Promise<unknown>) => work(),
      } as never),
    })

    const response = await worker.fetch(new Request(
      'https://w03.internal/internal/content/contents/content_public_1/translations',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ sourceLanguage: 'en', targetLanguage: 'fr', mode: 'MANUAL' }),
      },
    ), {} as never)

    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toMatchObject({
      data: {
        sourceLanguage: 'en',
        targetLanguage: 'fr',
        translatedTitle: 'Article public',
        translatedBody: 'Corps traduit',
        status: 'READY',
      },
    })
    expect(providerTranslate).toHaveBeenCalledWith(expect.objectContaining({
      title: sourceRow.title,
      body: 'Original body',
      sourceLanguage: 'en',
      targetLanguage: 'fr',
    }))
    expect(writeArtifact).toHaveBeenCalledOnce()
    expect(listPublishedMembersOnlyBodyReferences).toHaveBeenCalledWith(sourceRow.body_ref, 51)
  })

  it('rejects caller-supplied source text and unknown request fields', async () => {
    const worker = createW03ContentWorker()
    const response = await worker.fetch(new Request(
      'https://w03.internal/internal/content/contents/content_public_1/translations',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sourceLanguage: 'en',
          targetLanguage: 'fr',
          mode: 'MANUAL',
          sourceText: 'untrusted client text',
        }),
      },
    ), {} as never)
    expect(response.status).toBe(422)
  })

  it('requires an idempotency key before accessing translation runtime', async () => {
    const runtimeProvider = vi.fn()
    const worker = createW03ContentWorker({
      contentTranslationReadRuntimeProvider: runtimeProvider,
    })
    const missingKey = new Headers(headers)
    missingKey.delete('Idempotency-Key')
    const response = await worker.fetch(new Request(
      'https://w03.internal/internal/content/contents/content_public_1/translations',
      {
        method: 'POST',
        headers: missingKey,
        body: JSON.stringify({ sourceLanguage: 'en', targetLanguage: 'fr', mode: 'MANUAL' }),
      },
    ), {} as never)
    expect(response.status).toBe(428)
    expect(runtimeProvider).not.toHaveBeenCalled()
  })
  it('returns 429 when the global or per-user hard budget is exhausted', async () => {
    const worker = createW03ContentWorker({
      contentDetailReadStoreProvider: () => ({ getContent: async () => ({ ...sourceRow }) } as never),
      contentContextReadStoreProvider: () => ({
        listPublishedMembersOnlyBodyReferences: async () => [],
      } as never),
      contentTranslationReadRuntimeProvider: () => ({
        storage: {
          readCanonicalSourceBody: async () => 'Original body',
          readArtifact: vi.fn(),
          writeArtifact: vi.fn(),
        },
        metadata: {
          findCandidate: async () => null,
          get: async () => null,
          insertReady: async (record: ContentTranslationMetadata) => record,
        },
        budget: {
          checkIdempotency: async () => {},
          reserve: async () => { throw new Error('W03_TRANSLATION_BUDGET_EXHAUSTED') },
          settle: async () => {},
        },
        providerIdentity: { id: 'cloudflare-workers-ai', model: '@cf/meta/m2m100-1.2b' },
        provider: {
          id: 'cloudflare-workers-ai',
          model: '@cf/meta/m2m100-1.2b',
          translate: async () => ({ title: 'Article public', body: 'Corps traduit' }),
        },
        withIdentityLock: async (_identity: unknown, work: () => Promise<unknown>) => work(),
      } as never),
    })
    const response = await worker.fetch(new Request(
      'https://w03.internal/internal/content/contents/content_public_1/translations',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ sourceLanguage: 'en', targetLanguage: 'fr', mode: 'MANUAL' }),
      },
    ), {} as never)
    expect(response.status).toBe(429)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'TRANSLATION_BUDGET_EXHAUSTED' },
    })
  })

})
