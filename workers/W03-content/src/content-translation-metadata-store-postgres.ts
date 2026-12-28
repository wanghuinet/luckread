import type { TranslationIdentity } from './content-translation.js'

export type ContentTranslationMetadata = Readonly<{
  translationId: string
  identity: TranslationIdentity
  contentVersion: number
  artifactObjectKey: string
  artifactContentType: 'application/json; charset=utf-8'
  artifactSizeBytes: number
  artifactSha256: string
  createdAt: string
  updatedAt: string
}>

export type TranslationCacheCandidate = Readonly<Pick<TranslationIdentity, 'contentId' | 'contentRevision' | 'sourceContentHash' | 'sourceLanguage' | 'targetLanguage' | 'providerId' | 'providerModel'>>

export type ContentTranslationMetadataStore = Readonly<{
  get(identity: TranslationIdentity): Promise<ContentTranslationMetadata | null>
  findCandidate(candidate: TranslationCacheCandidate): Promise<ContentTranslationMetadata | null>
  insertReady(record: ContentTranslationMetadata): Promise<ContentTranslationMetadata>
}>

export type ContentTranslationMetadataPostgresDatabase = {
  query<T = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: T[] }>
}

type TranslationMetadataRow = {
  translation_id: string
  content_id: string
  content_revision: number
  content_version: number
  source_language: string
  target_language: string
  source_content_hash: string
  provider_id: string
  provider_model: string
  artifact_object_key: string
  artifact_content_type: string
  artifact_size_bytes: number | string
  artifact_sha256: string
  created_at: Date | string
  updated_at: Date | string
}

const timestampString = (value: Date | string): string => {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString()
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return new Date(value).toISOString()
  throw new Error('W03_TRANSLATION_METADATA_TIMESTAMP_INVALID')
}

const toMetadata = (row: TranslationMetadataRow): ContentTranslationMetadata => {
  const size = Number(row.artifact_size_bytes)
  if (
    !Number.isSafeInteger(size) || size < 1 ||
    row.artifact_content_type !== 'application/json; charset=utf-8' ||
    !/^[0-9a-f]{64}$/.test(row.source_content_hash) ||
    !/^[0-9a-f]{64}$/.test(row.artifact_sha256)
  ) throw new Error('W03_TRANSLATION_METADATA_ROW_INVALID')
  return {
    translationId: row.translation_id,
    identity: {
      contentId: row.content_id,
      contentRevision: row.content_revision,
      sourceContentHash: row.source_content_hash,
      sourceLanguage: row.source_language,
      targetLanguage: row.target_language,
      providerId: row.provider_id,
      providerModel: row.provider_model,
    },
    contentVersion: row.content_version,
    artifactObjectKey: row.artifact_object_key,
    artifactContentType: 'application/json; charset=utf-8',
    artifactSizeBytes: size,
    artifactSha256: row.artifact_sha256,
    createdAt: timestampString(row.created_at),
    updatedAt: timestampString(row.updated_at),
  }
}

const COLUMNS = 'translation_id, content_id, content_revision, content_version, ' +
  'source_language, target_language, source_content_hash, provider_id, provider_model, ' +
  'artifact_object_key, artifact_content_type, artifact_size_bytes, artifact_sha256, created_at, updated_at'

const IDENTITY_WHERE = 'content_id = $1 AND content_revision = $2 AND source_content_hash = $3 ' +
  'AND source_language = $4 AND target_language = $5 AND provider_id = $6 AND provider_model = $7'

const identityValues = (identity: TranslationIdentity): unknown[] => [
  identity.contentId,
  identity.contentRevision,
  identity.sourceContentHash,
  identity.sourceLanguage,
  identity.targetLanguage,
  identity.providerId,
  identity.providerModel,
]

export function createPostgresContentTranslationMetadataStore(
  database: ContentTranslationMetadataPostgresDatabase,
): ContentTranslationMetadataStore {
  return {
    async findCandidate(candidate) {
      try {
        const result = await database.query<TranslationMetadataRow>(
          'SELECT ' + COLUMNS + ' FROM content_translations WHERE ' +
            'content_id = $1 AND content_revision = $2 AND source_content_hash = $3 ' +
            'AND source_language = $4 AND target_language = $5 AND provider_id = $6 AND provider_model = $7 ' +
            "AND status = 'READY' ORDER BY created_at DESC LIMIT 2",
          [candidate.contentId, candidate.contentRevision, candidate.sourceContentHash,
            candidate.sourceLanguage, candidate.targetLanguage, candidate.providerId, candidate.providerModel],
        )
        // Source language is explicitly selected by the user; only the exact language identity is reusable.
        return result.rows.length === 1 ? toMetadata(result.rows[0]!) : null
      } catch {
        throw new Error('W03_TRANSLATION_METADATA_READ_UNAVAILABLE')
      }
    },

    async get(identity) {
      try {
        const result = await database.query<TranslationMetadataRow>(
          'SELECT ' + COLUMNS + ' FROM content_translations WHERE ' + IDENTITY_WHERE + ' LIMIT 1',
          identityValues(identity),
        )
        return result.rows[0] ? toMetadata(result.rows[0]) : null
      } catch {
        throw new Error('W03_TRANSLATION_METADATA_READ_UNAVAILABLE')
      }
    },

    async insertReady(record) {
      const values = [
        record.translationId,
        record.identity.contentId,
        record.identity.contentRevision,
        record.contentVersion,
        record.identity.sourceContentHash,
        record.identity.sourceLanguage,
        record.identity.targetLanguage,
        record.identity.providerId,
        record.identity.providerModel,
        record.artifactObjectKey,
        record.artifactContentType,
        record.artifactSizeBytes,
        record.artifactSha256,
        'READY',
        record.createdAt,
        record.updatedAt,
      ]
      try {
        const inserted = await database.query<TranslationMetadataRow>(
          'INSERT INTO content_translations (' +
            'translation_id, content_id, content_revision, content_version, source_language, ' +
            'target_language, source_content_hash, provider_id, provider_model, artifact_object_key, ' +
            'artifact_content_type, artifact_size_bytes, artifact_sha256, status, created_at, updated_at' +
          ') VALUES ($1, $2, $3, $4, $6, $7, $5, $8, $9, $10, $11, $12, $13, $14, $15, $16) ' +
          'ON CONFLICT (content_id, content_revision, source_content_hash, source_language, ' +
            'target_language, provider_id, provider_model) DO NOTHING ' +
          'RETURNING ' + COLUMNS,
          values,
        )
        if (inserted.rows[0]) return toMetadata(inserted.rows[0])

        // A concurrent request for the same translation identity wins once.
        // Return its immutable metadata; callers must read and verify that R2 object.
        const existing = await database.query<TranslationMetadataRow>(
          'SELECT ' + COLUMNS + ' FROM content_translations WHERE ' + IDENTITY_WHERE + ' LIMIT 1',
          identityValues(record.identity),
        )
        if (existing.rows[0]) return toMetadata(existing.rows[0])
        throw new Error('W03_TRANSLATION_METADATA_CONFLICT')
      } catch (error) {
        if (error instanceof Error && error.message === 'W03_TRANSLATION_METADATA_CONFLICT') throw error
        throw new Error('W03_TRANSLATION_METADATA_WRITE_UNAVAILABLE')
      }
    },
  }
}
