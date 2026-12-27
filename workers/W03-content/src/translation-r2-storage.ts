import { AwsClient } from 'aws4fetch'

import { sha256Hex } from './content-translation.js'

export const TRANSLATION_SOURCE_BODY_MAX_BYTES = 16_384
export const TRANSLATION_ARTIFACT_MAX_BYTES = 512_000

export type TranslationR2Environment = Readonly<{
  R2_ACCOUNT_ID?: string
  R2_BUCKET_NAME?: string
  R2_ACCESS_KEY_ID?: string
  R2_SECRET_ACCESS_KEY?: string
}>

export type TranslationR2Object = Readonly<{
  bytes: Uint8Array
  contentType: string
  sha256: string
}>

export type TranslationR2Storage = Readonly<{
  readCanonicalSourceBody(bodyRef: unknown): Promise<string>
  readArtifact(objectKey: string, expectedSha256?: string): Promise<TranslationR2Object>
  writeArtifact(objectKey: string, artifactJson: string): Promise<TranslationR2Object>
}>

export class TranslationR2StorageError extends Error {
  constructor(
    readonly code: 'NOT_CONFIGURED' | 'INVALID_BODY_REFERENCE' | 'INVALID_OBJECT_KEY' |
      'OBJECT_NOT_FOUND' | 'INVALID_CONTENT_TYPE' | 'OBJECT_TOO_LARGE' |
      'STORAGE_UNAVAILABLE' | 'INTEGRITY_MISMATCH',
  ) {
    super('W03_TRANSLATION_R2_' + code)
    this.name = 'TranslationR2StorageError'
  }
}

type SignedFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const decodeCanonicalBodyKey = (value: unknown): string => {
  if (typeof value !== 'string' || value.length < 1 || value.length > 2048) {
    throw new TranslationR2StorageError('INVALID_BODY_REFERENCE')
  }
  let url: URL
  try { url = new URL(value) } catch {
    throw new TranslationR2StorageError('INVALID_BODY_REFERENCE')
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'img.luckread.com' ||
    url.port || url.username || url.password ||
    url.search || url.hash || url.origin !== 'https://img.luckread.com' ||
    url.pathname.startsWith('//')
  ) throw new TranslationR2StorageError('INVALID_BODY_REFERENCE')

  const segments = url.pathname.slice(1).split('/')
  if (segments.length !== 2 || segments[0] !== 'media' || !segments[1]) {
    throw new TranslationR2StorageError('INVALID_BODY_REFERENCE')
  }
  let filename: string
  try { filename = decodeURIComponent(segments[1]!) } catch {
    throw new TranslationR2StorageError('INVALID_BODY_REFERENCE')
  }
  if (
    filename.length > 255 ||
    filename.includes('/') || filename.includes('\\') ||
    filename === '.' || filename === '..' ||
    /[\u0000-\u001f\u007f]/.test(filename) ||
    !/^luckread-post-[A-Za-z0-9_-]{8,200}\.txt$/.test(filename)
  ) throw new TranslationR2StorageError('INVALID_BODY_REFERENCE')
  return 'media/' + filename
}

const validateTranslationObjectKey = (value: unknown): string => {
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    !value.startsWith('content-translations/') ||
    value.includes('\\') ||
    value.split('/').some((segment) => !segment || segment === '.' || segment === '..') ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) throw new TranslationR2StorageError('INVALID_OBJECT_KEY')
  return value
}

const encodeObjectKeyPath = (key: string): string =>
  key.split('/').map((segment) => encodeURIComponent(segment)).join('/')

const readBoundedBody = async (response: Response, maxBytes: number): Promise<Uint8Array> => {
  const contentLength = response.headers.get('content-length')
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new TranslationR2StorageError('OBJECT_TOO_LARGE')
  }
  if (!response.body) throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new TranslationR2StorageError('OBJECT_TOO_LARGE')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

const mimeType = (value: string | null): string =>
  (value ?? '').split(';', 1)[0]!.trim().toLowerCase()

const sha256BytesHex = async (bytes: Uint8Array): Promise<string> => {
  const digestInput = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(digestInput).set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', digestInput)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function createTranslationR2Storage(
  env: TranslationR2Environment,
  signedFetch?: SignedFetch,
): TranslationR2Storage {
  const accountId = env.R2_ACCOUNT_ID?.trim() ?? ''
  const bucketName = env.R2_BUCKET_NAME?.trim() ?? ''
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() ?? ''
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() ?? ''
  if (!/^[a-f0-9]{32}$/i.test(accountId) ||
      !/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(bucketName) ||
      bucketName.includes('placeholder') ||
      !accessKeyId || !secretAccessKey) {
    throw new TranslationR2StorageError('NOT_CONFIGURED')
  }

  const client = signedFetch ? null : new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: 'auto',
  })
  const send: SignedFetch = signedFetch ?? ((input, init) => client!.fetch(input, init))
  const objectUrl = (key: string): string =>
    'https://' + accountId + '.r2.cloudflarestorage.com/' +
    bucketName + '/' + encodeObjectKeyPath(key)

  const getObject = async (key: string, maxBytes: number, expectedMime: string): Promise<TranslationR2Object> => {
    let response: Response
    try {
      response = await send(objectUrl(key), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(5_000),
        headers: { accept: expectedMime },
      })
    } catch {
      throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
    }
    if (response.status === 404) throw new TranslationR2StorageError('OBJECT_NOT_FOUND')
    if (!response.ok || response.status >= 300) {
      await response.body?.cancel().catch(() => undefined)
      throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
    }
    if (mimeType(response.headers.get('content-type')) !== expectedMime) {
      await response.body?.cancel().catch(() => undefined)
      throw new TranslationR2StorageError('INVALID_CONTENT_TYPE')
    }
    const bytes = await readBoundedBody(response, maxBytes)
    return {
      bytes,
      contentType: response.headers.get('content-type')!,
      sha256: await sha256BytesHex(bytes),
    }
  }

  return {
    async readCanonicalSourceBody(bodyRef) {
      const key = decodeCanonicalBodyKey(bodyRef)
      const object = await getObject(key, TRANSLATION_SOURCE_BODY_MAX_BYTES, 'text/plain')
      try {
        const body = new TextDecoder('utf-8', { fatal: true }).decode(object.bytes)
        if (!body.trim()) throw new Error('empty')
        return body
      } catch {
        throw new TranslationR2StorageError('INVALID_CONTENT_TYPE')
      }
    },

    async readArtifact(objectKey, expectedSha256) {
      const key = validateTranslationObjectKey(objectKey)
      const object = await getObject(key, TRANSLATION_ARTIFACT_MAX_BYTES, 'application/json')
      if (expectedSha256 && object.sha256 !== expectedSha256) {
        throw new TranslationR2StorageError('INTEGRITY_MISMATCH')
      }
      return object
    },

    async writeArtifact(objectKey, artifactJson) {
      const key = validateTranslationObjectKey(objectKey)
      const bytes = new TextEncoder().encode(artifactJson)
      if (bytes.length < 1 || bytes.length > TRANSLATION_ARTIFACT_MAX_BYTES) {
        throw new TranslationR2StorageError('OBJECT_TOO_LARGE')
      }
      const requestBody = new ArrayBuffer(bytes.byteLength)
      new Uint8Array(requestBody).set(bytes)
      let response: Response
      try {
        response = await send(objectUrl(key), {
          method: 'PUT',
          redirect: 'manual',
          signal: AbortSignal.timeout(5_000),
          headers: {
            'content-type': 'application/json; charset=utf-8',
          },
          body: requestBody,
        })
      } catch {
        throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
      }
      if (!response.ok || response.status >= 300) {
        await response.body?.cancel().catch(() => undefined)
        throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
      }
      const expectedSha256 = await sha256Hex(artifactJson)
      const verified = await getObject(key, TRANSLATION_ARTIFACT_MAX_BYTES, 'application/json')
      if (verified.sha256 !== expectedSha256 || verified.bytes.length !== bytes.length) {
        throw new TranslationR2StorageError('INTEGRITY_MISMATCH')
      }
      return verified
    },
  }
}

export { decodeCanonicalBodyKey as resolveCanonicalTranslationBodyObjectKey }
