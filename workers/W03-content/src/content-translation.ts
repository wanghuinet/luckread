import {
  LOCALE_MANIFEST,
  getLocaleTag,
  type LocaleId,
} from '../../../packages/i18n/src/index.js'

export type TranslationMode = 'MANUAL' | 'AUTO'

export type TranslationIdentity = Readonly<{
  contentId: string
  contentRevision: number
  sourceContentHash: string
  sourceLanguage: string
  targetLanguage: string
  providerId: string
  providerModel: string
}>

export type TranslationArtifact = TranslationIdentity & Readonly<{
  schemaVersion: 1
  generatedAt: string
  title: string
  body: string
}>

const supportedTargets = new Map<string, LocaleId>()
for (const locale of LOCALE_MANIFEST.locales) {
  supportedTargets.set(locale.id.toLowerCase(), locale.id)
  supportedTargets.set(locale.tag.toLowerCase(), locale.id)
}
supportedTargets.set('zh-hans', 'zh')
supportedTargets.set('zh-hans-cn', 'zh')
supportedTargets.set('zh-hant', 'tw')
supportedTargets.set('zh-hant-tw', 'tw')

const requiredText = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('W03_TRANSLATION_INVALID_' + field.toUpperCase())
  }
  return value.trim()
}

const safePathSegment = (value: string, field: string): string => {
  const normalized = requiredText(value, field)
  if (normalized === '.' || normalized === '..' || normalized.length > 240) {
    throw new TypeError('W03_TRANSLATION_INVALID_' + field.toUpperCase())
  }
  return encodeURIComponent(normalized)
}

export function resolveTranslationTargetLanguage(value: unknown): {
  locale: LocaleId
  languageTag: string
} {
  const raw = requiredText(value, 'target_language').replace(/_/g, '-').toLowerCase()
  const locale = supportedTargets.get(raw)
  if (!locale) throw new TypeError('W03_TRANSLATION_UNSUPPORTED_TARGET_LANGUAGE')
  return { locale, languageTag: getLocaleTag(locale) }
}

export function normalizeTranslationSourceLanguage(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'und'
  const raw = requiredText(value, 'source_language').replace(/_/g, '-')
  if (raw.toLowerCase() === 'und') return 'und'
  try {
    const [canonical] = Intl.getCanonicalLocales(raw)
    if (!canonical || canonical.length > 35) throw new Error('invalid')
    return canonical
  } catch {
    throw new TypeError('W03_TRANSLATION_INVALID_SOURCE_LANGUAGE')
  }
}

export function assertTranslationModeAllowed(input: {
  mode: TranslationMode
  userInitiated: boolean
  autoTranslationEnabled: boolean
  configuredTargetLanguage: string | null
  requestedTargetLanguage: string
}): void {
  if (input.mode === 'MANUAL') {
    if (input.userInitiated !== true) {
      throw new TypeError('W03_TRANSLATION_MANUAL_REQUIRES_USER_ACTION')
    }
    return
  }
  if (input.mode !== 'AUTO' ||
      input.autoTranslationEnabled !== true ||
      !input.configuredTargetLanguage ||
      input.configuredTargetLanguage !== input.requestedTargetLanguage) {
    throw new TypeError('W03_TRANSLATION_AUTO_NOT_ENABLED')
  }
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function createTranslationArtifactObjectKey(identity: TranslationIdentity): string {
  if (!Number.isSafeInteger(identity.contentRevision) || identity.contentRevision < 1) {
    throw new TypeError('W03_TRANSLATION_INVALID_CONTENT_REVISION')
  }
  if (!/^[0-9a-f]{64}$/.test(identity.sourceContentHash)) {
    throw new TypeError('W03_TRANSLATION_INVALID_SOURCE_HASH')
  }
  createTranslationIdentityKey(identity)
  const target = resolveTranslationTargetLanguage(identity.targetLanguage)
  return [
    'content-translations',
    safePathSegment(identity.contentId, 'content_id'),
    String(identity.contentRevision),
    identity.sourceContentHash,
    safePathSegment(target.languageTag, 'target_language'),
    safePathSegment(identity.providerId, 'provider_id'),
    safePathSegment(identity.providerModel, 'provider_model') + '.json',
  ].join('/')
}

export function createTranslationIdentityKey(identity: TranslationIdentity): string {
  const fields = [
    requiredText(identity.contentId, 'content_id'),
    String(identity.contentRevision),
    requiredText(identity.sourceContentHash, 'source_content_hash'),
    normalizeTranslationSourceLanguage(identity.sourceLanguage),
    resolveTranslationTargetLanguage(identity.targetLanguage).languageTag,
    requiredText(identity.providerId, 'provider_id'),
    requiredText(identity.providerModel, 'provider_model'),
  ]
  if (!Number.isSafeInteger(identity.contentRevision) || identity.contentRevision < 1) {
    throw new TypeError('W03_TRANSLATION_INVALID_CONTENT_REVISION')
  }
  if (!/^[0-9a-f]{64}$/.test(identity.sourceContentHash)) {
    throw new TypeError('W03_TRANSLATION_INVALID_SOURCE_HASH')
  }
  const sourceLanguage = normalizeTranslationSourceLanguage(identity.sourceLanguage)
  const targetLanguage = resolveTranslationTargetLanguage(identity.targetLanguage).languageTag
  if (sourceLanguage !== 'und' && sourceLanguage.split('-')[0].toLowerCase() === targetLanguage.split('-')[0].toLowerCase()) {
    throw new TypeError('W03_TRANSLATION_SOURCE_EQUALS_TARGET')
  }
  return fields.map((field) => encodeURIComponent(field)).join('|')
}

export function createTranslationArtifact(input: {
  identity: TranslationIdentity
  title: string
  body: string
  generatedAt: string
}): TranslationArtifact {
  createTranslationIdentityKey(input.identity)
  const generatedAt = requiredText(input.generatedAt, 'generated_at')
  if (!Number.isFinite(Date.parse(generatedAt))) {
    throw new TypeError('W03_TRANSLATION_INVALID_GENERATED_AT')
  }
  const target = resolveTranslationTargetLanguage(input.identity.targetLanguage)
  return {
    schemaVersion: 1,
    ...input.identity,
    sourceLanguage: normalizeTranslationSourceLanguage(input.identity.sourceLanguage),
    targetLanguage: target.languageTag,
    title: requiredText(input.title, 'translated_title'),
    body: requiredText(input.body, 'translated_body'),
    generatedAt: new Date(generatedAt).toISOString(),
  }
}

export function isTranslationArtifactForIdentity(
  artifact: unknown,
  expected: TranslationIdentity,
): artifact is TranslationArtifact {
  if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) return false
  const value = artifact as Record<string, unknown>
  try {
    const expectedKey = createTranslationIdentityKey(expected)
    const actualKey = createTranslationIdentityKey({
      contentId: String(value.contentId ?? ''),
      contentRevision: Number(value.contentRevision),
      sourceContentHash: String(value.sourceContentHash ?? ''),
      sourceLanguage: String(value.sourceLanguage ?? ''),
      targetLanguage: String(value.targetLanguage ?? ''),
      providerId: String(value.providerId ?? ''),
      providerModel: String(value.providerModel ?? ''),
    })
    return value.schemaVersion === 1 &&
      actualKey === expectedKey &&
      typeof value.title === 'string' && value.title.trim().length > 0 &&
      typeof value.body === 'string' && value.body.trim().length > 0 &&
      typeof value.generatedAt === 'string' && Number.isFinite(Date.parse(value.generatedAt))
  } catch {
    return false
  }
}
