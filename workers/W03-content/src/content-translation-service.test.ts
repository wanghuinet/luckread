import { describe, expect, it } from 'vitest'
import { createContentTranslationService } from './content-translation-service.js'
import type { TranslationIdentity } from './content-translation.js'
import type { ContentTranslationMetadata, ContentTranslationMetadataStore } from './content-translation-metadata-store-postgres.js'
import type { TranslationR2Storage } from './translation-r2-storage.js'

const source = {
  id: 'post_123', revision: 3, version: 8, title: 'Hello', bodyRef: 'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
}
const body = 'Original body'
const bytesByKey = new Map<string, Uint8Array>()
let cached: ContentTranslationMetadata | null = null
let translateCalls = 0
let sourceLoads = 0

const setup = (options: { stale?: boolean; cache?: boolean; noSource?: boolean; readOnly?: boolean } = {}) => {
  cached = options.cache ? {
    translationId: 'tr_1',
    identity: {
      contentId: source.id, contentRevision: source.revision, sourceContentHash: 'wrong',
      sourceLanguage: 'en', targetLanguage: 'fr', providerId: 'mock', providerModel: 'v1',
    },
    contentVersion: source.version,
    artifactObjectKey: 'content-translations/post_123/3/' + 'a'.repeat(64) + '/fr/v1.json',
    artifactContentType: 'application/json; charset=utf-8',
    artifactSizeBytes: 1,
    artifactSha256: 'a'.repeat(64),
    createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
  } : null
  translateCalls = 0
  sourceLoads = 0
  bytesByKey.clear()
  const metadata: ContentTranslationMetadataStore = {
    findCandidate: async (candidate) => cached &&
      cached.identity.contentId === candidate.contentId &&
      cached.identity.contentRevision === candidate.contentRevision &&
      cached.identity.sourceContentHash === candidate.sourceContentHash &&
      cached.identity.sourceLanguage === candidate.sourceLanguage &&
      cached.identity.targetLanguage === candidate.targetLanguage &&
      cached.identity.providerId === candidate.providerId &&
      cached.identity.providerModel === candidate.providerModel ? cached : null,
    get: async (identity) => cached?.identity.sourceContentHash === identity.sourceContentHash ? cached : null,
    insertReady: async (record) => { cached = record; return record },
  }
  const storage: TranslationR2Storage = {
    readCanonicalSourceBody: async () => body,
    readArtifact: async (key) => {
      const bytes = bytesByKey.get(key)
      if (!bytes) throw new Error('missing artifact')
      return { bytes, contentType: 'application/json; charset=utf-8', sha256: 'a'.repeat(64) }
    },
    writeArtifact: async (key, json) => {
      const bytes = new TextEncoder().encode(json)
      bytesByKey.set(key, bytes)
      return { bytes, contentType: 'application/json; charset=utf-8', sha256: 'a'.repeat(64) }
    },
  }
  const service = createContentTranslationService({
    loadAuthorizedSource: async () => {
      sourceLoads += 1
      if (options.noSource) return null
      return options.stale && sourceLoads > 1 ? { ...source, version: source.version + 1 } : source
    },
    storage,
    metadata,
    budget: {
      checkIdempotency: async () => {},
      reserve: async ({ principalUserId }) => ({ requestId: 'budget-request-1', principalUserId, usageDay: '2026-12-27', reservedCalls: 22 }),
      settle: async () => {},
    },
    providerIdentity: { id: 'mock', model: 'v1' },
    ...(options.readOnly ? {} : {
      provider: {
        id: 'mock', model: 'v1',
        translate: async (value: { onModelCallStarted?: () => void }) => { value.onModelCallStarted?.(); translateCalls += 1; return { title: 'Bonjour', body: 'Corps traduit' } },
      },
    }),
    withIdentityLock: async (_identity: TranslationIdentity, work) => work(),
    now: () => new Date('2026-12-27T12:00:00.000Z'),
  })
  return { service, storage, metadata }
}

const input = {
  contentId: source.id, principalUserId: 'user_1', sourceLanguage: 'en', targetLanguage: 'fr',
  mode: 'MANUAL' as const, userInitiated: true, idempotencyKey: 'test-translation-request-1',
}

describe('W03 translation orchestration', () => {
  it('generates an immutable artifact after explicit user action and revalidates source revision', async () => {
    const { service } = setup()
    const result = await service.translate(input)
    expect(result.cacheHit).toBe(false)
    expect(result.artifact).toMatchObject({ title: 'Bonjour', body: 'Corps traduit', contentVersion: source.version })
    expect(result.metadata.artifactObjectKey).toContain('content-translations/post_123/3/')
    expect(translateCalls).toBe(1)
  })

  it('reuses a verified R2 artifact for an identical translation identity', async () => {
    const { service } = setup()
    const first = await service.translate(input)
    const second = await service.translate(input)
    expect(first.cacheHit).toBe(false)
    expect(second.cacheHit).toBe(true)
    expect(second.artifact).toMatchObject({ title: 'Bonjour', body: 'Corps traduit', contentVersion: source.version })
    expect(translateCalls).toBe(1)
  })

  it('reads only the verified current artifact without invoking detection or translation', async () => {
    const { service } = setup()
    const generated = await service.translate(input)
    const priorTranslateCalls = translateCalls
    sourceLoads = 0

    const current = await service.readCurrent({
      contentId: input.contentId,
      principalUserId: input.principalUserId,
      targetLanguage: input.targetLanguage,
      sourceLanguage: input.sourceLanguage,
    })

    expect(current).not.toBeNull()
    expect(current?.artifact).toMatchObject({
      title: generated.artifact.title,
      body: generated.artifact.body,
      contentVersion: source.version,
    })
    expect(current?.metadata.translationId).toBe(generated.metadata.translationId)
    expect(translateCalls).toBe(priorTranslateCalls)
    expect(sourceLoads).toBe(2)
  })

  it('reads an existing artifact with provider identity only and no detector/provider instance', async () => {
    const { service, storage, metadata } = setup()
    await service.translate(input)
    const priorTranslateCalls = translateCalls
    sourceLoads = 0
    const readOnly = createContentTranslationService({
      loadAuthorizedSource: async () => {
        sourceLoads += 1
        return source
      },
      storage,
      metadata,
      budget: {
        checkIdempotency: async () => {},
        reserve: async ({ principalUserId }) => ({ requestId: 'budget-request-2', principalUserId, usageDay: '2026-12-27', reservedCalls: 22 }),
        settle: async () => {},
      },
      providerIdentity: { id: 'mock', model: 'v1' },
      withIdentityLock: async (_identity: TranslationIdentity, work) => work(),
    })
    const current = await readOnly.readCurrent({
      contentId: input.contentId,
      principalUserId: input.principalUserId,
      targetLanguage: input.targetLanguage,
      sourceLanguage: input.sourceLanguage,
    })
    expect(current?.artifact).toMatchObject({ title: 'Bonjour', body: 'Corps traduit' })
    expect(translateCalls).toBe(priorTranslateCalls)
    expect(sourceLoads).toBe(2)
  })

  it('returns no translation when the current source revision has no matching artifact', async () => {
    const { service } = setup()
    const current = await service.readCurrent({
      contentId: input.contentId,
      principalUserId: input.principalUserId,
      targetLanguage: input.targetLanguage,
      sourceLanguage: input.sourceLanguage,
    })
    expect(current).toBeNull()
    expect(translateCalls).toBe(0)
  })

  it('does not read a translation when the canonical source authorization denies access', async () => {
    const { service } = setup({ noSource: true })
    await expect(service.readCurrent({
      contentId: input.contentId,
      principalUserId: input.principalUserId,
      targetLanguage: input.targetLanguage,
      sourceLanguage: input.sourceLanguage,
    })).rejects.toThrow('W03_TRANSLATION_CONTENT_NOT_ACCESSIBLE')
    expect(translateCalls).toBe(0)
  })

  it('rejects AUTO mode unconditionally in V1, before reading or translating content', async () => {
    const { service } = setup()
    await expect(service.translate({ ...input, mode: 'AUTO', userInitiated: false }))
      .rejects.toThrow('W03_TRANSLATION_AUTO_NOT_ENABLED')
    await expect(service.translate({ ...input, mode: 'AUTO', userInitiated: true }))
      .rejects.toThrow('W03_TRANSLATION_AUTO_NOT_ENABLED')
    expect(sourceLoads).toBe(0)
    expect(translateCalls).toBe(0)
  })

  it('does not expose content when the canonical authorization resolver denies access', async () => {
    const { service } = setup({ noSource: true })
    await expect(service.translate(input)).rejects.toThrow('W03_TRANSLATION_CONTENT_NOT_ACCESSIBLE')
    expect(translateCalls).toBe(0)
  })

  it('rejects a source edit that occurs while the provider is translating', async () => {
    const { service } = setup({ stale: true })
    await expect(service.translate(input)).rejects.toThrow('W03_TRANSLATION_SOURCE_CHANGED_DURING_GENERATION')
    expect(translateCalls).toBe(1)
    expect(cached).toBeNull()
  })
})
