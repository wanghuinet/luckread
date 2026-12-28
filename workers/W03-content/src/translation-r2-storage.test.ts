import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createTranslationR2Storage,
  resolveCanonicalTranslationBodyObjectKey,
  TranslationR2StorageError,
} from './translation-r2-storage.js'

const accountId = '79bc4972db97457390c619aa8fb6d37e'
const sourceBucket = 'luckread-w01-assets'
const targetBucket = 'luckread-content-translations'
const env = {
  R2_ACCOUNT_ID: accountId,
  SOURCE_R2_BUCKET_NAME: sourceBucket,
  SOURCE_R2_ACCESS_KEY_ID: 'source-access-key',
  SOURCE_R2_SECRET_ACCESS_KEY: 'source-secret-key',
  TRANSLATION_R2_BUCKET_NAME: targetBucket,
  TRANSLATION_R2_ACCESS_KEY_ID: 'translation-access-key',
  TRANSLATION_R2_SECRET_ACCESS_KEY: 'translation-secret-key',
}
const objects = new Map<string, { bytes: Uint8Array; contentType: string }>()

const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const request = input instanceof Request ? input : new Request(input, init)
  const url = new URL(request.url)
  const bucket = url.pathname.split('/')[1]!
  const key = decodeURIComponent(url.pathname.split('/').slice(2).join('/'))
  const objectKey = bucket + '/' + key
  if (request.method === 'PUT') {
    if (request.headers.get('if-none-match') === '*' && objects.has(objectKey)) {
      return new Response(null, { status: 412 })
    }
    const bytes = new Uint8Array(await request.arrayBuffer())
    objects.set(objectKey, {
      bytes,
      contentType: request.headers.get('content-type') ?? '',
    })
    return new Response(null, { status: 200 })
  }
  const found = objects.get(objectKey)
  if (!found) return new Response(null, { status: 404 })
  return new Response(found.bytes.buffer.slice(found.bytes.byteOffset, found.bytes.byteOffset + found.bytes.byteLength) as ArrayBuffer, {
    status: 200,
    headers: {
      'content-type': found.contentType,
      'content-length': String(found.bytes.byteLength),
    },
  })
})

afterEach(() => {
  mockFetch.mockClear()
  vi.unstubAllGlobals()
  objects.clear()
})

describe('W03 least-privilege S3-compatible R2 translation storage adapter', () => {
  it('accepts only the canonical first-party uploaded post text body URL', () => {
    expect(resolveCanonicalTranslationBodyObjectKey(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).toBe('media/luckread-post-abcdefgh1234.txt')
    expect(resolveCanonicalTranslationBodyObjectKey(
      'https://img.luckread.com/media/luckread-content-123e4567-e89b-12d3-a456-426614174000.txt',
    )).toBe('media/luckread-content-123e4567-e89b-12d3-a456-426614174000.txt')
    for (const value of [
      'https://evil.example/media/luckread-post-abcdefgh1234.txt',
      'http://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
      'https://img.luckread.com/media/../secret.txt',
      'https://img.luckread.com/media/luckread-post-short.txt',
      'https://img.luckread.com/media/luckread-content-not-a-uuid.txt',
      'https://img.luckread.com/media/luckread-content-123E4567-E89B-12D3-A456-426614174000.txt',
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt?download=1',
      'https://img.luckread.com/media/a/b.txt',
    ]) {
      expect(() => resolveCanonicalTranslationBodyObjectKey(value)).toThrow(TranslationR2StorageError)
    }
  })

  it('fails closed unless distinct source-read and translation-read/write credentials are configured', () => {
    expect(() => createTranslationR2Storage({})).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
    expect(() => createTranslationR2Storage({
      ...env,
      TRANSLATION_R2_BUCKET_NAME: sourceBucket,
    })).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
    expect(() => createTranslationR2Storage({
      ...env,
      SOURCE_R2_SECRET_ACCESS_KEY: '',
    })).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
  })

  it('reads bounded original source text only from the source-media bucket', async () => {
    objects.set(sourceBucket + '/media/luckread-post-abcdefgh1234.txt', {
      bytes: new TextEncoder().encode('Original native-app source text'),
      contentType: 'text/plain',
    })
    objects.set(sourceBucket + '/media/luckread-content-123e4567-e89b-12d3-a456-426614174000.txt', {
      bytes: new TextEncoder().encode('Original H5 source text'),
      contentType: 'text/plain',
    })
    vi.stubGlobal('fetch', mockFetch)
    const storage = createTranslationR2Storage(env)
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).resolves.toBe('Original native-app source text')
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-content-123e4567-e89b-12d3-a456-426614174000.txt',
    )).resolves.toBe('Original H5 source text')
    const firstRequest = mockFetch.mock.calls[0]?.[0]
    expect(firstRequest instanceof Request ? firstRequest.url : String(firstRequest))
      .toContain('/' + sourceBucket + '/media/')
  })

  it('writes a translation artifact once, verifies it, and refuses overwrite with different bytes', async () => {
    vi.stubGlobal('fetch', mockFetch)
    const storage = createTranslationR2Storage(env)
    const key = 'content-translations/post_123/7/' + 'a'.repeat(64) + '/fr/model-v1.json'
    const artifact = JSON.stringify({ schemaVersion: 1, title: 'Bonjour', body: 'Texte traduit' })
    const written = await storage.writeArtifact(key, artifact)
    expect(new TextDecoder().decode(written.bytes)).toBe(artifact)
    expect(objects.has(targetBucket + '/' + key)).toBe(true)
    await expect(storage.readArtifact(key, written.sha256)).resolves.toMatchObject({ sha256: written.sha256 })
    await expect(storage.writeArtifact(key, JSON.stringify({ title: 'Different', body: 'Payload' })))
      .rejects.toThrow('W03_TRANSLATION_R2_INTEGRITY_MISMATCH')
  })

  it('rejects invalid keys, wrong MIME types and oversized source objects', async () => {
    vi.stubGlobal('fetch', mockFetch)
    const storage = createTranslationR2Storage(env)
    await expect(storage.readArtifact('../outside.json')).rejects.toThrow('W03_TRANSLATION_R2_INVALID_OBJECT_KEY')
    objects.set(sourceBucket + '/media/luckread-post-abcdefgh1234.txt', {
      bytes: new Uint8Array(16_385),
      contentType: 'text/plain',
    })
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).rejects.toThrow('W03_TRANSLATION_R2_OBJECT_TOO_LARGE')
    objects.set(sourceBucket + '/media/luckread-post-abcdefgh1234.txt', {
      bytes: new TextEncoder().encode('Original source text'),
      contentType: 'application/octet-stream',
    })
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).rejects.toThrow('W03_TRANSLATION_R2_INVALID_CONTENT_TYPE')
  })
})
