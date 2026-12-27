import { describe, expect, it } from 'vitest'

import {
  createTranslationR2Storage,
  resolveCanonicalTranslationBodyObjectKey,
  TranslationR2StorageError,
  type TranslationR2Bucket,
  type TranslationR2BucketObject,
} from './translation-r2-storage.js'

const object = (value: string, contentType: string): TranslationR2BucketObject => {
  const bytes = new TextEncoder().encode(value)
  return {
    size: bytes.byteLength,
    httpMetadata: { contentType },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  }
}

const memoryBucket = (): TranslationR2Bucket & { objects: Map<string, TranslationR2BucketObject> } => {
  const objects = new Map<string, TranslationR2BucketObject>()
  return {
    objects,
    get: async (key) => objects.get(key) ?? null,
    put: async (key, value, options) => {
      const bytes = new Uint8Array(value)
      const text = new TextDecoder().decode(bytes)
      objects.set(key, object(text, options.httpMetadata.contentType))
    },
  }
}

const sourceBucket = memoryBucket()
const translationBucket = memoryBucket()
sourceBucket.objects.set('media/luckread-post-abcdefgh1234.txt', object('Original source text', 'text/plain'))

const env = {
  TRANSLATION_R2: translationBucket,
  CONTENT_SOURCE_R2: sourceBucket,
  TRANSLATION_R2_BUCKET_NAME: 'luckread-content-translations',
}

describe('W03 least-privilege R2 translation storage adapter', () => {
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
    ]) {
      expect(() => resolveCanonicalTranslationBodyObjectKey(value)).toThrow(TranslationR2StorageError)
    }
  })

  it('fails closed unless distinct source and private translation R2 bindings are configured', () => {
    expect(() => createTranslationR2Storage({})).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
    expect(() => createTranslationR2Storage({
      ...env,
      TRANSLATION_R2_BUCKET_NAME: 'luckread-w01-assets-placeholder',
    })).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
    expect(() => createTranslationR2Storage({
      ...env,
      CONTENT_SOURCE_R2: undefined,
    })).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
  })

  it('reads bounded original source text only from the source-media bucket', async () => {
    const storage = createTranslationR2Storage(env)
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).resolves.toBe('Original source text')
    expect(translationBucket.objects.has('media/luckread-post-abcdefgh1234.txt')).toBe(false)
  })

  it('writes and verifies immutable translation JSON only in the translation bucket', async () => {
    const storage = createTranslationR2Storage(env)
    const key = 'content-translations/post_123/7/' + 'a'.repeat(64) + '/fr/model-v1.json'
    const artifact = JSON.stringify({ schemaVersion: 1, title: 'Bonjour', body: 'Texte traduit' })
    const written = await storage.writeArtifact(key, artifact)
    expect(new TextDecoder().decode(written.bytes)).toBe(artifact)
    expect(translationBucket.objects.has(key)).toBe(true)
    await expect(storage.readArtifact(key, written.sha256)).resolves.toMatchObject({ sha256: written.sha256 })
    await expect(storage.readArtifact(key, '0'.repeat(64))).rejects.toThrow('W03_TRANSLATION_R2_INTEGRITY_MISMATCH')
  })

  it('rejects invalid object keys, wrong content types and oversized source objects', async () => {
    const storage = createTranslationR2Storage(env)
    await expect(storage.readArtifact('../outside.json')).rejects.toThrow('W03_TRANSLATION_R2_INVALID_OBJECT_KEY')
    sourceBucket.objects.set('media/luckread-post-abcdefgh1234.txt', object('x'.repeat(16_385), 'text/plain'))
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).rejects.toThrow('W03_TRANSLATION_R2_OBJECT_TOO_LARGE')
    sourceBucket.objects.set('media/luckread-post-abcdefgh1234.txt', object('Original source text', 'application/octet-stream'))
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).rejects.toThrow('W03_TRANSLATION_R2_INVALID_CONTENT_TYPE')
    sourceBucket.objects.set('media/luckread-post-abcdefgh1234.txt', object('Original source text', 'text/plain'))
  })
})
