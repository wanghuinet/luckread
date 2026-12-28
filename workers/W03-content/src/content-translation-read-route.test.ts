import { describe, expect, it, vi } from 'vitest'
import { createW03ContentWorker } from './index.js'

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

describe('W03 current translation read HTTP route', () => {
  it('reads current translation metadata only after canonical content and body access checks', async () => {
    const readCanonicalSourceBody = vi.fn(async () => 'Original body')
    const findCandidate = vi.fn(async () => null)
    const listPublishedMembersOnlyBodyReferences = vi.fn(async () => [])
    const worker = createW03ContentWorker({
      contentDetailReadStoreProvider: () => ({
        getContent: async () => ({ ...sourceRow }),
      } as never),
      contentContextReadStoreProvider: () => ({
        listPublishedMembersOnlyBodyReferences,
      } as never),
      contentTranslationReadRuntimeProvider: () => ({
        storage: {
          readCanonicalSourceBody,
          readArtifact: vi.fn(),
          writeArtifact: vi.fn(),
        },
        metadata: {
          findCandidate,
          get: vi.fn(),
          insertReady: vi.fn(),
        },
        withIdentityLock: async (_identity: unknown, work: () => Promise<unknown>) => work(),
        providerIdentity: { id: 'test-provider', model: 'test-model' },
      } as never),
    })

    const response = await worker.fetch(new Request(
      'https://w03.internal/internal/content/contents/content_public_1/translations/fr?sourceLanguage=en',
      {
        headers: {
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Correlation-Id': 'translation-read-route-test',
          'X-LuckRead-Principal-User-Id': 'reader_1',
          'X-LuckRead-Principal-Layer': 'L2',
        },
      },
    ), {} as never)

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ data: null })
    expect(readCanonicalSourceBody).toHaveBeenCalledWith(sourceRow.body_ref)
    expect(listPublishedMembersOnlyBodyReferences).toHaveBeenCalledWith(sourceRow.body_ref, 51)
    expect(findCandidate).toHaveBeenCalledOnce()
  })

  it('requires the authenticated W01 principal before accessing content', async () => {
    const getContent = vi.fn()
    const worker = createW03ContentWorker({
      contentDetailReadStoreProvider: () => ({ getContent } as never),
    })
    const response = await worker.fetch(new Request(
      'https://w03.internal/internal/content/contents/content_public_1/translations/fr?sourceLanguage=en',
      {
        headers: {
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Correlation-Id': 'translation-read-unauthenticated',
        },
      },
    ), {} as never)
    expect(response.status).toBe(401)
    expect(getContent).not.toHaveBeenCalled()
  })
})
