import { describe, expect, it } from 'vitest'

import {
  createTranslationR2Storage,
  resolveCanonicalTranslationBodyObjectKey,
  TranslationR2StorageError,
} from './translation-r2-storage.js'

const env = {
  R2_ACCOUNT_ID: 'a'.repeat(32),
  R2_BUCKET_NAME: 'luckread-translation-test',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: 'test-secret-key',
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

  it('fails closed until W03-only R2 credentials and an explicitly configured bucket are present', () => {
    expect(() => createTranslationR2Storage({})).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
    const withoutBucket = {
      R2_ACCOUNT_ID: env.R2_ACCOUNT_ID,
      R2_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID,
      R2_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY,
    }
    expect(() => createTranslationR2Storage(withoutBucket)).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
    expect(() => createTranslationR2Storage({ ...env, R2_BUCKET_NAME: 'luckread-w01-assets-placeholder' })).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
    expect(() => createTranslationR2Storage({ ...env, R2_BUCKET_NAME: 'Invalid/Bucket' })).toThrow('W03_TRANSLATION_R2_NOT_CONFIGURED')
  })

  it('reads a bounded source body from the existing media prefix', async () => {
    const calls: Array<{ url: string; method: string }> = []
    const storage = createTranslationR2Storage(env, async (input, init) => {
      calls.push({ url: String(input), method: String(init?.method) })
      return new Response('Original source text', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'content-length': '20' },
      })
    })
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).resolves.toBe('Original source text')
    expect(calls).toEqual([{
      url: 'https://' + 'a'.repeat(32) +
        '.r2.cloudflarestorage.com/luckread-translation-test/media/luckread-post-abcdefgh1234.txt',
      method: 'GET',
    }])
  })

  it('writes then reads back a static JSON artifact and verifies exact bytes', async () => {
    const objects = new Map<string, Uint8Array>()
    const storage = createTranslationR2Storage(env, async (input, init) => {
      const key = new URL(String(input)).pathname
      if (init?.method === 'PUT') {
        objects.set(key, new Uint8Array(init.body as Uint8Array))
        return new Response(null, { status: 200 })
      }
      const bytes = objects.get(key)
      return bytes
        ? new Response(new TextDecoder().decode(bytes), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } })
        : new Response(null, { status: 404 })
    })
    const artifact = JSON.stringify({ schemaVersion: 1, title: 'Bonjour', body: 'Texte traduit' })
    const written = await storage.writeArtifact(
      'content-translations/post_123/7/' + 'a'.repeat(64) + '/fr/model-v1.json',
      artifact,
    )
    expect(written.bytes).toEqual(new TextEncoder().encode(artifact))
    await expect(storage.readArtifact(
      'content-translations/post_123/7/' + 'a'.repeat(64) + '/fr/model-v1.json',
      written.sha256,
    )).resolves.toMatchObject({ sha256: written.sha256 })
  })

  it('rejects invalid object keys, redirects, wrong content types and oversized objects', async () => {
    const storage = createTranslationR2Storage(env, async (_input, init) => {
      if (init?.method === 'PUT') return new Response(null, { status: 200 })
      return new Response('too much', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'content-length': '16385' },
      })
    })
    await expect(storage.readArtifact('../outside.json')).rejects.toThrow('W03_TRANSLATION_R2_INVALID_OBJECT_KEY')
    await expect(storage.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).rejects.toThrow('W03_TRANSLATION_R2_OBJECT_TOO_LARGE')

    const redirecting = createTranslationR2Storage(env, async () =>
      new Response(null, { status: 302, headers: { location: 'https://evil.example' } }))
    await expect(redirecting.readCanonicalSourceBody(
      'https://img.luckread.com/media/luckread-post-abcdefgh1234.txt',
    )).rejects.toThrow('W03_TRANSLATION_R2_STORAGE_UNAVAILABLE')
  })
})
