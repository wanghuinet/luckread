import { AwsClient } from 'aws4fetch'

export const TRANSLATION_SOURCE_BODY_MAX_BYTES = 16_384
export const TRANSLATION_ARTIFACT_MAX_BYTES = 512_000
const R2_REQUEST_TIMEOUT_MS = 5_000

export type TranslationR2Object = Readonly<{
  bytes: Uint8Array
  contentType: string
  sha256: string
}>

export type TranslationR2Environment = Readonly<{
  R2_ACCOUNT_ID?: string
  SOURCE_R2_BUCKET_NAME?: string
  SOURCE_R2_ACCESS_KEY_ID?: string
  SOURCE_R2_SECRET_ACCESS_KEY?: string
  TRANSLATION_R2_BUCKET_NAME?: string
  TRANSLATION_R2_ACCESS_KEY_ID?: string
  TRANSLATION_R2_SECRET_ACCESS_KEY?: string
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
    !(/^luckread-post-[A-Za-z0-9_-]{8,200}\.txt$/.test(filename) ||
      /^luckread-content-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.txt$/i.test(filename))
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

const digest = async (bytes: Uint8Array): Promise<string> => {
  const input = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(input).set(bytes)
  const value = await crypto.subtle.digest('SHA-256', input)
  return [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const encodeObjectKey = (key: string): string =>
  key.split('/').map((segment) => encodeURIComponent(segment)).join('/')

const readBoundedResponse = async (
  response: Response,
  maxBytes: number,
  expectedMime: string,
): Promise<TranslationR2Object> => {
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.split(';', 1)[0]!.trim().toLowerCase() !== expectedMime) {
    throw new TranslationR2StorageError('INVALID_CONTENT_TYPE')
  }
  const declaredLength = response.headers.get('content-length')
  if (declaredLength !== null) {
    const size = Number(declaredLength)
    if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes) {
      throw new TranslationR2StorageError('OBJECT_TOO_LARGE')
    }
  }
  if (!response.body) throw new TranslationR2StorageError('OBJECT_NOT_FOUND')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      total += part.value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new TranslationR2StorageError('OBJECT_TOO_LARGE')
      }
      chunks.push(part.value)
    }
  } catch (error) {
    if (error instanceof TranslationR2StorageError) throw error
    throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
  }
  if (declaredLength !== null && Number(declaredLength) !== total) {
    throw new TranslationR2StorageError('OBJECT_TOO_LARGE')
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes, contentType, sha256: await digest(bytes) }
}

type R2Client = Readonly<{ fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> }>

const createR2Client = (accessKeyId: string, secretAccessKey: string): R2Client =>
  new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: 'auto',
    retries: 0,
  })

export function createTranslationR2Storage(env: TranslationR2Environment): TranslationR2Storage {
  const accountId = env.R2_ACCOUNT_ID?.trim() ?? ''
  const sourceBucketName = env.SOURCE_R2_BUCKET_NAME?.trim() ?? ''
  const targetBucketName = env.TRANSLATION_R2_BUCKET_NAME?.trim() ?? ''
  const sourceAccessKeyId = env.SOURCE_R2_ACCESS_KEY_ID?.trim() ?? ''
  const sourceSecretAccessKey = env.SOURCE_R2_SECRET_ACCESS_KEY ?? ''
  const targetAccessKeyId = env.TRANSLATION_R2_ACCESS_KEY_ID?.trim() ?? ''
  const targetSecretAccessKey = env.TRANSLATION_R2_SECRET_ACCESS_KEY ?? ''

  const validBucket = (value: string): boolean =>
    /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(value)
  if (
    !/^[a-f0-9]{32}$/i.test(accountId) ||
    !validBucket(sourceBucketName) ||
    !validBucket(targetBucketName) ||
    sourceBucketName === targetBucketName ||
    targetBucketName.includes('placeholder') ||
    !sourceAccessKeyId || !sourceSecretAccessKey ||
    !targetAccessKeyId || !targetSecretAccessKey
  ) throw new TranslationR2StorageError('NOT_CONFIGURED')

  const endpoint = 'https://' + accountId + '.r2.cloudflarestorage.com'
  const sourceClient = createR2Client(sourceAccessKeyId, sourceSecretAccessKey)
  const targetClient = createR2Client(targetAccessKeyId, targetSecretAccessKey)

  const request = async (
    client: R2Client,
    bucket: string,
    key: string,
    method: 'GET' | 'PUT',
    body?: Uint8Array,
    headers?: Record<string, string>,
  ): Promise<Response> => {
    try {
      // Copy into a fixed ArrayBuffer for Workers' BodyInit typing and to avoid
      // exposing the caller's mutable Uint8Array view to the signed request.
      const requestBody = body ? new ArrayBuffer(body.byteLength) : undefined
      if (body && requestBody) new Uint8Array(requestBody).set(body)
      return await client.fetch(
        endpoint + '/' + bucket + '/' + encodeObjectKey(key),
        {
          method,
          headers,
          ...(requestBody ? { body: requestBody } : {}),
          signal: AbortSignal.timeout(R2_REQUEST_TIMEOUT_MS),
        },
      )
    } catch {
      throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
    }
  }

  const read = async (
    client: R2Client,
    bucket: string,
    key: string,
    maxBytes: number,
    expectedMime: string,
  ): Promise<TranslationR2Object> => {
    const response = await request(client, bucket, key, 'GET')
    if (response.status === 404) throw new TranslationR2StorageError('OBJECT_NOT_FOUND')
    if (!response.ok) throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
    return readBoundedResponse(response, maxBytes, expectedMime)
  }

  return {
    async readCanonicalSourceBody(bodyRef) {
      const key = decodeCanonicalBodyKey(bodyRef)
      const object = await read(sourceClient, sourceBucketName, key, TRANSLATION_SOURCE_BODY_MAX_BYTES, 'text/plain')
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
      const object = await read(targetClient, targetBucketName, key, TRANSLATION_ARTIFACT_MAX_BYTES, 'application/json')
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
      const expectedSha256 = await digest(bytes)
      const response = await request(
        targetClient,
        targetBucketName,
        key,
        'PUT',
        bytes,
        {
          'content-type': 'application/json; charset=utf-8',
          'if-none-match': '*',
        },
      )
      if (response.status === 412) {
        const existing = await read(targetClient, targetBucketName, key, TRANSLATION_ARTIFACT_MAX_BYTES, 'application/json')
        if (existing.sha256 !== expectedSha256 || existing.bytes.byteLength !== bytes.byteLength) {
          throw new TranslationR2StorageError('INTEGRITY_MISMATCH')
        }
        return existing
      }
      if (!response.ok) throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')

      const verified = await read(targetClient, targetBucketName, key, TRANSLATION_ARTIFACT_MAX_BYTES, 'application/json')
      if (verified.sha256 !== expectedSha256 || verified.bytes.byteLength !== bytes.byteLength) {
        throw new TranslationR2StorageError('INTEGRITY_MISMATCH')
      }
      return verified
    },
  }
}

export { decodeCanonicalBodyKey as resolveCanonicalTranslationBodyObjectKey }
