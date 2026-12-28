import { describe, expect, it } from 'vitest'

import {
  createPostgresContentTranslationMetadataStore,
  type ContentTranslationMetadata,
  type ContentTranslationMetadataPostgresDatabase,
} from './content-translation-metadata-store-postgres.js'

const identity = {
  contentId: 'post_123',
  contentRevision: 4,
  sourceContentHash: 'a'.repeat(64),
  sourceLanguage: 'en',
  targetLanguage: 'fr',
  providerId: 'provider-a',
  providerModel: 'model-v1',
}
const record: ContentTranslationMetadata = {
  translationId: 'tr_123',
  identity,
  contentVersion: 9,
  artifactObjectKey: 'content-translations/post_123/4/' + 'a'.repeat(64) + '/fr/model-v1.json',
  artifactContentType: 'application/json; charset=utf-8',
  artifactSizeBytes: 128,
  artifactSha256: 'b'.repeat(64),
  createdAt: '2026-12-27T12:00:00.000Z',
  updatedAt: '2026-12-27T12:00:00.000Z',
}
const row = {
  translation_id: record.translationId,
  content_id: identity.contentId,
  content_revision: identity.contentRevision,
  content_version: record.contentVersion,
  source_language: identity.sourceLanguage,
  target_language: identity.targetLanguage,
  source_content_hash: identity.sourceContentHash,
  provider_id: identity.providerId,
  provider_model: identity.providerModel,
  artifact_object_key: record.artifactObjectKey,
  artifact_content_type: record.artifactContentType,
  artifact_size_bytes: record.artifactSizeBytes,
  artifact_sha256: record.artifactSha256,
  created_at: record.createdAt,
  updated_at: record.updatedAt,
}

describe('W03 PostgreSQL translation metadata store', () => {
  it('reads only by the full immutable translation identity', async () => {
    let queryText = ''
    let queryValues: readonly unknown[] = []
    const db: ContentTranslationMetadataPostgresDatabase = {
      query: async (text, values = []) => {
        queryText = text
        queryValues = values
        return { rows: [row] as never[] }
      },
    }
    const store = createPostgresContentTranslationMetadataStore(db)
    await expect(store.get(identity)).resolves.toMatchObject({
      translationId: 'tr_123',
      identity,
      artifactSha256: 'b'.repeat(64),
    })
    expect(queryText).toContain('source_content_hash = $3')
    expect(queryText).toContain('provider_model = $7')
    expect(queryValues).toEqual([
      identity.contentId, identity.contentRevision, identity.sourceContentHash,
      identity.sourceLanguage, identity.targetLanguage, identity.providerId, identity.providerModel,
    ])
  })

  it('finds a cache candidate for the exact selected source language', async () => {
    let queryText = ''
    let queryValues: readonly unknown[] = []
    const db: ContentTranslationMetadataPostgresDatabase = {
      query: async (text, values = []) => {
        queryText = text
        queryValues = values
        return { rows: [row] as never[] }
      },
    }
    const store = createPostgresContentTranslationMetadataStore(db)
    await expect(store.findCandidate({
      contentId: identity.contentId, contentRevision: identity.contentRevision,
      sourceContentHash: identity.sourceContentHash, sourceLanguage: identity.sourceLanguage,
      targetLanguage: identity.targetLanguage,
      providerId: identity.providerId, providerModel: identity.providerModel,
    })).resolves.toMatchObject({ identity })
    expect(queryText).toContain('source_content_hash = $3')
    expect(queryText).toContain('source_language = $4')
    expect(queryText).toContain('target_language = $5')
    expect(queryText).toContain('LIMIT 2')
    expect(queryValues).toEqual([
      identity.contentId, identity.contentRevision, identity.sourceContentHash,
      identity.sourceLanguage, identity.targetLanguage, identity.providerId, identity.providerModel,
    ])
  })

  it('does not return a translation for a different source-language selection', async () => {
    const db: ContentTranslationMetadataPostgresDatabase = {
      query: async () => ({ rows: [row, { ...row, source_language: 'fr' }] as never[] }),
    }
    const store = createPostgresContentTranslationMetadataStore(db)
    await expect(store.findCandidate({
      contentId: identity.contentId, contentRevision: identity.contentRevision,
      sourceContentHash: identity.sourceContentHash, sourceLanguage: identity.sourceLanguage,
      targetLanguage: identity.targetLanguage,
      providerId: identity.providerId, providerModel: identity.providerModel,
    })).resolves.toBeNull()
  })

  it('inserts immutable READY metadata only after the caller has written and verified R2', async () => {
    let queryText = ''
    let queryValues: unknown[] = []
    const db: ContentTranslationMetadataPostgresDatabase = {
      query: async (text, values = []) => {
        queryText = text
        queryValues = values
        return { rows: [row] as never[] }
      },
    }
    const store = createPostgresContentTranslationMetadataStore(db)
    await expect(store.insertReady(record)).resolves.toMatchObject({ translationId: 'tr_123' })
    expect(queryText).toContain('INSERT INTO content_translations')
    expect(queryValues[13]).toBe('READY')
    expect(queryText).toContain('ON CONFLICT')
    expect(queryText).toContain('RETURNING')
  })

  it('returns the existing winner on a concurrent duplicate identity', async () => {
    let calls = 0
    const db: ContentTranslationMetadataPostgresDatabase = {
      query: async () => {
        calls += 1
        return calls === 1 ? { rows: [] } : { rows: [row] as never[] }
      },
    }
    const store = createPostgresContentTranslationMetadataStore(db)
    await expect(store.insertReady(record)).resolves.toMatchObject({ translationId: 'tr_123' })
    expect(calls).toBe(2)
  })

  it('fails closed when a metadata row has invalid integrity fields', async () => {
    const db: ContentTranslationMetadataPostgresDatabase = {
      query: async () => ({ rows: [{ ...row, artifact_sha256: 'invalid' }] as never[] }),
    }
    const store = createPostgresContentTranslationMetadataStore(db)
    await expect(store.get(identity)).rejects.toThrow('W03_TRANSLATION_METADATA_READ_UNAVAILABLE')
  })
})
