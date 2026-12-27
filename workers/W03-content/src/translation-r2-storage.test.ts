import { describe, expect, it } from 'vitest'

import {
  createTranslationR2Storage,
  resolveCanonicalTranslationBodyObjectKey,
  TranslationR2StorageError,
} from './translation-r2-storage.js'

const createBucket = (initial: Record<string, { body: string; contentType: string }> = {}) => {
  const objects = new Map(Object.entries(initial))
  const calls: Array<{ operation: string; key: string }> = []
  const bucket = {
    get: async (key: string) => {
      calls.push({ operation: 'get', key })
      const item = objects.get(key)
      if (!item) return null
      const bytes = new TextEncoder().encode(item.body)
      return {
        size: bytes.byteLength,
        httpMetadata: { contentType: item.contentType },
        body: new Response(bytes).body!,
      }
    },
    put: async (key: string, value: ArrayBuffer, options?: R2PutOptions) => {
      calls.push({ operation: 'put', key })
      objects.set(key, {
        body: new TextDecoder().decode(value),
        contentType: options?.httpMetadata?.contentType ?? '',
      })
      return {} as R2Object
    },
  } as unknown as R2Bucket
  return { bucket, calls, objects }
}

describe('W03 native R2 translation storage adapter', () => {
  it('accepts only the canonical first-party uploaded post text body URL', () => {
    expect(resolveCanonicalTranslationBodyObjectKey(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).toBe('media/luckread-post-abcdefgh1234.txt')
    for (const value of [
      'https://evil.example/media/luckread-post-abcdefgh1234.txt',
      'http://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
      'https://img.luckread.com/media/../secret.txt',
      'https://img.luckread.com/media/luckread-post-short.txt',
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt?download=1',
      'https://img.luckread.com/media/a/b.txt',
    ]) expect(() => resolveCanonicalTranslationBodyObjectKey(value)).toThrow(TranslationR2StorageError)
  })

  it('fails closed when the existing R2 bucket binding is absent', () => {
    expect(() => createTranslationR2Storage({})).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
  })

  it('reads a bounded source body from the existing media prefix', async () => {
    const { bucket, calls } = createBucket({
      'media/luckread-post-abcdefgh1234.txt': {
        body: 'Original source text',
        contentType: 'text/plain; charset=utf-8',
      },
    })
    const storage = createTranslationR2Storage({ R2: bucket })
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).resolves.toBe('Original source text')
    expect(calls).toEqual([{ operation: 'get', key: 'media/luckread-post-abcdefgh1234.txt' }])
  })

  it('writes then reads back a static JSON artifact and verifies exact bytes', async () => {
    const { bucket, calls } = createBucket()
    const storage = createTranslationR2Storage({ R2: bucket })
    const artifact = JSON.stringify({ schemaVersion: 1, title: 'Bonjour', body: 'Texte traduit' })
    const key = 'content-translations/post_123/7/' + 'a'.repeat(64) + '/fr/model-v1.json'
    const written = await storage.writeArtifact(key, artifact)
    expect(written.bytes).toEqual(new TextEncoder().encode(artifact))
    await expect(storage.readArtifact(key, written.sha256)).resolves.toMatchObject({ sha256: written.sha256 })
    expect(calls.map((call) => call.operation)).toEqual(['put', 'get', 'get'])
  })

  it('rejects invalid object keys, wrong content types and oversized objects', async () => {
    const { bucket } = createBucket({
      'media/luckread-post-abcdefgh1234.txt': {
        body: 'x'.repeat(16_385),
        contentType: 'text/plain; charset=utf-8',
      },
      'content-translations/post_123/a.json': {
        body: '{}',
        contentType: 'text/plain',
      },
    })
    const storage = createTranslationR2Storage({ R2: bucket })
    await expect(storage.readArtifact('../outside.json')).rejects.toThrow('W03_TRANSLATION_R2_INVALID_OBJECT_KEY')
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).rejects.toThrow('W03_TRANSLATION_R2_OBJECT_TOO_LARGE')
    await expect(storage.readArtifact('content-translations/post_123/a.json'))
      .rejects.toThrow('W03_TRANSLATION_R2_INVALID_CONTENT_TYPE')
  })
})
