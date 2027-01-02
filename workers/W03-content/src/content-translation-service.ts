import {
  assertTranslationModeAllowed,
  createTranslationArtifact,
  createTranslationArtifactObjectKey,
  normalizeTranslationSourceLanguage,
  resolveTranslationTargetLanguage,
  sha256Hex,
  isTranslationArtifactForIdentity,
  createTranslationIdentityKey,
  type TranslationArtifact,
  type TranslationIdentity,
  type TranslationMode,
} from './content-translation.js'
import type { TranslationBudgetClient } from './content-translation-budget-store-postgres.js'
import type {
  ContentTranslationMetadata,
  ContentTranslationMetadataStore,
} from './content-translation-metadata-store-postgres.js'
export type ContentTranslationStorage = Readonly<{
  readCanonicalSourceBody(bodyRef: unknown): Promise<string>
  readArtifact(objectKey: string, expectedSha256?: string): Promise<Readonly<{
    bytes: Uint8Array
    contentType: string
    sha256: string
  }>>
  writeArtifact(objectKey: string, artifactJson: string): Promise<Readonly<{
    bytes: Uint8Array
    contentType: string
    sha256: string
  }>>
}>

export type TranslationSourceContent = Readonly<{
  id: string
  revision: number
  version: number
  title: string
  bodyRef: string
}>

export type TranslationProvider = Readonly<{
  id: string
  model: string
  estimateModelCalls?(input: Readonly<{ title: string; body: string }>): number
  translate(input: Readonly<{
    title: string
    body: string
    sourceLanguage: string
    targetLanguage: string
    onModelCallStarted?: () => void
  }>): Promise<Readonly<{ title: string; body: string }>>
}>

export type ContentTranslationServiceInput = Readonly<{
  contentId: string
  principalUserId: string
  targetLanguage: string
  sourceLanguage: string
  expectedContentVersion?: number
  mode: TranslationMode
  userInitiated: boolean
  idempotencyKey: string
}>

export type ContentTranslationServiceResult = Readonly<{
  artifact: TranslationArtifact
  metadata: ContentTranslationMetadata
  cacheHit: boolean
}>

export type ContentTranslationServiceDependencies = Readonly<{
  loadAuthorizedSource(contentId: string, principalUserId: string): Promise<TranslationSourceContent | null>
  storage: ContentTranslationStorage
  metadata: ContentTranslationMetadataStore
  provider?: TranslationProvider
  providerIdentity?: Readonly<{ id: string; model: string }>
  budget?: Readonly<{
    checkIdempotency(input: Readonly<{ principalUserId: string; idempotencyKey: string; requestFingerprint: string }>, session?: TranslationBudgetClient): Promise<void>
    reserve(input: Readonly<{ principalUserId: string; idempotencyKey: string; requestFingerprint: string; requestedCalls: number }>, session?: TranslationBudgetClient): Promise<Readonly<{ requestId: string; principalUserId: string; usageDay: string; reservedCalls: number }>>
    settle(lease: Readonly<{ requestId: string; principalUserId: string; usageDay: string; reservedCalls: number }>, startedCalls: number, session?: TranslationBudgetClient, uncertain?: boolean): Promise<void>
  }>
  withIdentityLock<T>(identity: TranslationIdentity, work: (session?: TranslationBudgetClient) => Promise<T>): Promise<T>
  now?: () => Date
}>

const MAX_TRANSLATED_TEXT_BYTES = 480_000
// 16 KiB body can require 41 half-sized boundary chunks; the <=512-codepoint title adds one.
const MAX_PROVIDER_CALLS_PER_TRANSLATION = 42

const sourceFingerprintText = (title: string, body: string): string =>
  title.normalize('NFC') + '\u0000' + body.normalize('NFC')

const parseStoredArtifact = (bytes: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new Error('W03_TRANSLATION_CACHED_ARTIFACT_INVALID')
  }
}

const validateProviderOutput = (value: unknown): { title: string; body: string } => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('W03_TRANSLATION_PROVIDER_RESPONSE_INVALID')
  }
  const output = value as Record<string, unknown>
  if (
    typeof output.title !== 'string' || !output.title.trim() ||
    typeof output.body !== 'string' || !output.body.trim()
  ) throw new Error('W03_TRANSLATION_PROVIDER_RESPONSE_INVALID')
  const title = output.title.trim()
  const body = output.body.trim()
  const bytes = new TextEncoder().encode(title + '\u0000' + body).byteLength
  if (bytes > MAX_TRANSLATED_TEXT_BYTES) {
    throw new Error('W03_TRANSLATION_PROVIDER_RESPONSE_TOO_LARGE')
  }
  return { title, body }
}

const readVerifiedCachedArtifact = async (
  dependencies: ContentTranslationServiceDependencies,
  cached: ContentTranslationMetadata,
  identity: TranslationIdentity,
  contentVersion: number,
): Promise<ContentTranslationServiceResult> => {
  if (cached.contentVersion !== contentVersion ||
      createTranslationIdentityKey(cached.identity) !== createTranslationIdentityKey(identity)) {
    throw new Error('W03_TRANSLATION_CACHED_ARTIFACT_INVALID')
  }
  const object = await dependencies.storage.readArtifact(cached.artifactObjectKey, cached.artifactSha256)
  if (object.bytes.byteLength !== cached.artifactSizeBytes) {
    throw new Error('W03_TRANSLATION_CACHE_SIZE_MISMATCH')
  }
  const artifact = parseStoredArtifact(object.bytes)
  if (!artifact || typeof artifact !== 'object' ||
      (artifact as Record<string, unknown>).contentVersion !== contentVersion ||
      !isTranslationArtifactForIdentity(artifact, identity)) {
    throw new Error('W03_TRANSLATION_CACHED_ARTIFACT_INVALID')
  }
  return { artifact, metadata: cached, cacheHit: true }
}

export function createContentTranslationService(
  dependencies: ContentTranslationServiceDependencies,
) {
  const now = dependencies.now ?? (() => new Date())
  const providerIdentity = dependencies.providerIdentity ?? dependencies.provider
  if (!providerIdentity?.id || !providerIdentity.model) {
    throw new Error('W03_TRANSLATION_PROVIDER_IDENTITY_REQUIRED')
  }

  return {
    /**
     * Read the one current immutable translation for the caller's currently
     * authorized source revision. This path never invokes language detection
     * or the translation provider.
     */
    async readCurrent(input: Readonly<{
      contentId: string
      principalUserId: string
      targetLanguage: string
      sourceLanguage: string
    }>): Promise<ContentTranslationServiceResult | null> {
      if (!input.contentId.trim() || !input.principalUserId.trim()) {
        throw new Error('W03_TRANSLATION_INVALID_REQUEST')
      }
      const target = resolveTranslationTargetLanguage(input.targetLanguage)
      const sourceLanguage = normalizeTranslationSourceLanguage(input.sourceLanguage)
      if (sourceLanguage === 'und') throw new Error('W03_TRANSLATION_SOURCE_LANGUAGE_REQUIRED')
      const source = await dependencies.loadAuthorizedSource(input.contentId, input.principalUserId)
      if (!source) throw new Error('W03_TRANSLATION_CONTENT_NOT_ACCESSIBLE')
      if (
        source.id !== input.contentId ||
        !Number.isSafeInteger(source.revision) || source.revision < 1 ||
        !Number.isSafeInteger(source.version) || source.version < 1 ||
        !source.title.trim() || !source.bodyRef.trim()
      ) throw new Error('W03_TRANSLATION_SOURCE_INVALID')

      const body = await dependencies.storage.readCanonicalSourceBody(source.bodyRef)
      const sourceHash = await sha256Hex(sourceFingerprintText(source.title, body))
      const candidate = await dependencies.metadata.findCandidate({
        contentId: source.id,
        contentRevision: source.revision,
        sourceContentHash: sourceHash,
        sourceLanguage: normalizeTranslationSourceLanguage(input.sourceLanguage),
        targetLanguage: target.languageTag,
        providerId: providerIdentity.id,
        providerModel: providerIdentity.model,
      })
      if (!candidate) return null

      return dependencies.withIdentityLock(candidate.identity, async () => {
        const currentCandidate = await dependencies.metadata.get(candidate.identity)
        if (!currentCandidate) return null
        const result = await readVerifiedCachedArtifact(
          dependencies,
          currentCandidate,
          candidate.identity,
          source.version,
        )

        // Re-authorize and re-fingerprint after the R2 read so an edit or
        // visibility change racing the read cannot return an obsolete artifact.
        const current = await dependencies.loadAuthorizedSource(input.contentId, input.principalUserId)
        if (
          !current ||
          current.id !== source.id ||
          current.revision !== source.revision ||
          current.version !== source.version ||
          current.title !== source.title ||
          current.bodyRef !== source.bodyRef
        ) throw new Error('W03_TRANSLATION_SOURCE_CHANGED_DURING_READ')
        const currentBody = await dependencies.storage.readCanonicalSourceBody(current.bodyRef)
        const currentHash = await sha256Hex(sourceFingerprintText(current.title, currentBody))
        if (currentHash !== sourceHash) {
          throw new Error('W03_TRANSLATION_SOURCE_CHANGED_DURING_READ')
        }
        return result
      })
    },

    async translate(input: ContentTranslationServiceInput): Promise<ContentTranslationServiceResult> {
      if (!input.contentId.trim() || !input.principalUserId.trim()) {
        throw new Error('W03_TRANSLATION_INVALID_REQUEST')
      }
      const target = resolveTranslationTargetLanguage(input.targetLanguage)
      const sourceLanguage = normalizeTranslationSourceLanguage(input.sourceLanguage)
      if (sourceLanguage === 'und') throw new Error('W03_TRANSLATION_SOURCE_LANGUAGE_REQUIRED')
      assertTranslationModeAllowed({
        mode: input.mode,
        userInitiated: input.userInitiated,
      })

      const source = await dependencies.loadAuthorizedSource(input.contentId, input.principalUserId)
      if (!source) throw new Error('W03_TRANSLATION_CONTENT_NOT_ACCESSIBLE')
      if (
        source.id !== input.contentId ||
        !Number.isSafeInteger(source.revision) || source.revision < 1 ||
        !Number.isSafeInteger(source.version) || source.version < 1 ||
        !source.title.trim()
      ) throw new Error('W03_TRANSLATION_SOURCE_INVALID')
      if (input.expectedContentVersion !== undefined && input.expectedContentVersion !== source.version) {
        throw new Error('W03_TRANSLATION_CONTENT_VERSION_CONFLICT')
      }

      const body = await dependencies.storage.readCanonicalSourceBody(source.bodyRef)
      const sourceHash = await sha256Hex(sourceFingerprintText(source.title, body))
      const cacheCandidate = await dependencies.metadata.findCandidate({
        contentId: source.id,
        contentRevision: source.revision,
        sourceContentHash: sourceHash,
        sourceLanguage,
        targetLanguage: target.languageTag,
        providerId: providerIdentity.id,
        providerModel: providerIdentity.model,
      })
      if (cacheCandidate) {
        const cachedResult = await dependencies.withIdentityLock(cacheCandidate.identity, async () => {
          const currentCandidate = await dependencies.metadata.get(cacheCandidate.identity)
          return currentCandidate
            ? readVerifiedCachedArtifact(dependencies, currentCandidate, cacheCandidate.identity, source.version)
            : null
        })
        if (cachedResult) return cachedResult
      }
      const provider = dependencies.provider
      if (!provider) throw new Error('W03_TRANSLATION_GENERATION_NOT_CONFIGURED')
      const identity: TranslationIdentity = {
        contentId: source.id,
        contentRevision: source.revision,
        sourceContentHash: sourceHash,
        sourceLanguage,
        targetLanguage: target.languageTag,
        providerId: providerIdentity.id,
        providerModel: providerIdentity.model,
      }

      return dependencies.withIdentityLock(identity, async (session) => {
        const requestFingerprint = await sha256Hex(JSON.stringify({
          contentId: source.id,
          contentRevision: source.revision,
          contentVersion: source.version,
          sourceContentHash: sourceHash,
          sourceLanguage,
          targetLanguage: target.languageTag,
          providerId: providerIdentity.id,
          providerModel: providerIdentity.model,
        }))
        const cached = await dependencies.metadata.get(identity)
        if (cached) {
          if (dependencies.budget) {
            try {
              await dependencies.budget.checkIdempotency({
                principalUserId: input.principalUserId,
                idempotencyKey: input.idempotencyKey,
                requestFingerprint,
              }, session)
            } catch (error) {
              // Budget-ledger failure must not make an already stored translation unreadable.
              if (!(error instanceof Error) || error.message !== 'W03_TRANSLATION_BUDGET_UNAVAILABLE') throw error
            }
          }
          return readVerifiedCachedArtifact(dependencies, cached, identity, source.version)
        }

        if (!dependencies.budget) throw new Error('W03_TRANSLATION_BUDGET_UNAVAILABLE')
        await dependencies.budget.checkIdempotency({
          principalUserId: input.principalUserId,
          idempotencyKey: input.idempotencyKey,
          requestFingerprint,
        }, session)
        const requestedCalls = provider.estimateModelCalls
          ? provider.estimateModelCalls({ title: source.title, body })
          : MAX_PROVIDER_CALLS_PER_TRANSLATION
        if (!Number.isSafeInteger(requestedCalls) || requestedCalls < 1 ||
            requestedCalls > MAX_PROVIDER_CALLS_PER_TRANSLATION) {
          throw new Error('W03_TRANSLATION_BUDGET_POLICY_INVALID')
        }
        const lease = await dependencies.budget.reserve({
          principalUserId: input.principalUserId,
          idempotencyKey: input.idempotencyKey,
          requestFingerprint,
          requestedCalls,
        }, session)
        let startedCalls = 0
        let uncertain = false
        try {
        if (lease.reservedCalls !== requestedCalls) {
          throw new Error('W03_TRANSLATION_BUDGET_POLICY_INVALID')
        }
        let translated: { title: string; body: string }
        try {
          translated = validateProviderOutput(await provider.translate({
            title: source.title,
            body,
            sourceLanguage,
            targetLanguage: target.languageTag,
            onModelCallStarted: () => { startedCalls += 1 },
          }))
        } catch (error) {
          if (error instanceof Error && error.message === 'W03_TRANSLATION_PROVIDER_TIMEOUT') {
            uncertain = true
          }
          throw error
        }

        const current = await dependencies.loadAuthorizedSource(input.contentId, input.principalUserId)
        if (
          !current ||
          current.id !== source.id ||
          current.revision !== source.revision ||
          current.version !== source.version ||
          current.title !== source.title ||
          current.bodyRef !== source.bodyRef
        ) throw new Error('W03_TRANSLATION_SOURCE_CHANGED_DURING_GENERATION')
        const currentBody = await dependencies.storage.readCanonicalSourceBody(current.bodyRef)
        const currentHash = await sha256Hex(sourceFingerprintText(current.title, currentBody))
        if (currentHash !== sourceHash) {
          throw new Error('W03_TRANSLATION_SOURCE_CHANGED_DURING_GENERATION')
        }

        const generatedAt = now().toISOString()
        const artifact = {
          ...createTranslationArtifact({
            identity,
            title: translated.title,
            body: translated.body,
            generatedAt,
          }),
          contentVersion: source.version,
        }
        const artifactJson = JSON.stringify(artifact)
        const objectKey = createTranslationArtifactObjectKey(identity)
        const written = await dependencies.storage.writeArtifact(objectKey, artifactJson)
        const metadata = await dependencies.metadata.insertReady({
          translationId: crypto.randomUUID(),
          identity,
          contentVersion: source.version,
          artifactObjectKey: objectKey,
          artifactContentType: 'application/json; charset=utf-8',
          artifactSizeBytes: written.bytes.byteLength,
          artifactSha256: written.sha256,
          createdAt: generatedAt,
          updatedAt: generatedAt,
        })
        if (
          metadata.contentVersion !== source.version ||
          metadata.artifactSha256 !== written.sha256 ||
          metadata.artifactSizeBytes !== written.bytes.byteLength
        ) throw new Error('W03_TRANSLATION_METADATA_ARTIFACT_MISMATCH')
        if (metadata.translationId !== undefined && metadata.translationId !== '') {
          if (metadata.artifactObjectKey !== objectKey) {
            throw new Error('W03_TRANSLATION_METADATA_ARTIFACT_MISMATCH')
          }
        }
        return { artifact, metadata, cacheHit: false }
        } finally {
          await dependencies.budget.settle(lease, startedCalls, session, uncertain)
        }
      })
    },
  }
}
