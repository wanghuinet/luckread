export const TRANSLATION_SOURCE_BODY_MAX_BYTES = 16_384
export const TRANSLATION_ARTIFACT_MAX_BYTES = 512_000

export type TranslationR2Object = Readonly<{
  bytes: Uint8Array
  contentType: string
  sha256: string
}>

export type TranslationR2BucketObject = Readonly<{
  size: number
  httpMetadata?: Readonly<{ contentType?: string }>
  arrayBuffer(): Promise<ArrayBuffer>
}>

export type TranslationR2Bucket = Readonly<{
  get(key: string): Promise<TranslationR2BucketObject | null>
  put(key: string, value: ArrayBuffer, options: {
    httpMetadata: { contentType: string }
  }): Promise<unknown>
}>

export type TranslationR2Environment = Readonly<{
  TRANSLATION_R2?: TranslationR2Bucket
  CONTENT_SOURCE_R2?: TranslationR2Bucket
  TRANSLATION_R2_BUCKET_NAME?: string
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
    /[\\u0000-\\u001f\\u007f]/.test(filename) ||
    !/^luckread-post-[A-Za-z0-9_-]{8,200}\\.txt$/.test(filename)
  ) throw new TranslationR2StorageError('INVALID_BODY_REFERENCE')
  return 'media/' + filename
}

const validateTranslationObjectKey = (value: unknown): string => {
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    !value.startsWith('content-translations/') ||
    value.includes('\\\\') ||
    value.split('/').some((segment) => !segment || segment === '.' || segment === '..') ||
    /[\\u0000-\\u001f\\u007f]/.test(value)
  ) throw new TranslationR2StorageError('INVALID_OBJECT_KEY')
  return value
}

const toBytes = async (
  object: TranslationR2BucketObject | null,
  maxBytes: number,
  expectedMime: string,
): Promise<TranslationR2Object> => {
  if (!object) throw new TranslationR2StorageError('OBJECT_NOT_FOUND')
  if (!Number.isSafeInteger(object.size) || object.size < 0 || object.size > maxBytes) {
    throw new TranslationR2StorageError('OBJECT_TOO_LARGE')
  }
  const contentType = object.httpMetadata?.contentType ?? ''
  if (contentType.split(';', 1)[0]!.trim().toLowerCase() !== expectedMime) {
    throw new TranslationR2StorageError('INVALID_CONTENT_TYPE')
  }
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await object.arrayBuffer())
  } catch {
    throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
  }
  if (bytes.byteLength !== object.size || bytes.byteLength > maxBytes) {
    throw new TranslationR2StorageError('OBJECT_TOO_LARGE')
  }
  const digestInput = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(digestInput).set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', digestInput)
  const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return { bytes, contentType, sha256 }
}

export function createTranslationR2Storage(env: TranslationR2Environment): TranslationR2Storage {
  const targetBucketName = env.TRANSLATION_R2_BUCKET_NAME?.trim() ?? ''
  const targetBucket = env.TRANSLATION_R2
  const sourceBucket = env.CONTENT_SOURCE_R2
  if (
    !targetBucket ||
    !sourceBucket ||
    !/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(targetBucketName) ||
    targetBucketName.includes('placeholder') ||
    typeof targetBucket.get !== 'function' ||
    typeof targetBucket.put !== 'function' ||
    typeof sourceBucket.get !== 'function'
  ) throw new TranslationR2StorageError('NOT_CONFIGURED')

  const read = async (
    bucket: TranslationR2Bucket,
    key: string,
    maxBytes: number,
    expectedMime: string,
  ): Promise<TranslationR2Object> => {
    let object: TranslationR2BucketObject | null
    try { object = await bucket.get(key) } catch {
      throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
    }
    return toBytes(object, maxBytes, expectedMime)
  }

  return {
    async readCanonicalSourceBody(bodyRef) {
      const key = decodeCanonicalBodyKey(bodyRef)
      const object = await read(sourceBucket, key, TRANSLATION_SOURCE_BODY_MAX_BYTES, 'text/plain')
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
      const object = await read(targetBucket, key, TRANSLATION_ARTIFACT_MAX_BYTES, 'application/json')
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
      const body = new ArrayBuffer(bytes.byteLength)
      new Uint8Array(body).set(bytes)
      try {
        await targetBucket.put(key, body, {
          httpMetadata: { contentType: 'application/json; charset=utf-8' },
        })
      } catch {
        throw new TranslationR2StorageError('STORAGE_UNAVAILABLE')
      }
      const verified = await read(targetBucket, key, TRANSLATION_ARTIFACT_MAX_BYTES, 'application/json')
      const expectedDigestInput = new ArrayBuffer(bytes.byteLength)
      new Uint8Array(expectedDigestInput).set(bytes)
      const expectedDigest = await crypto.subtle.digest('SHA-256', expectedDigestInput)
      const expectedSha256 = [...new Uint8Array(expectedDigest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
      if (verified.sha256 !== expectedSha256 || verified.bytes.byteLength !== bytes.byteLength) {
        throw new TranslationR2StorageError('INTEGRITY_MISMATCH')
      }
      return verified
    },
  }
}

export { decodeCanonicalBodyKey as resolveCanonicalTranslationBodyObjectKey }
