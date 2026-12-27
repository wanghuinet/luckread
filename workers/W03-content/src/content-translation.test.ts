import { describe, expect, it } from 'vitest'

import {
  assertTranslationModeAllowed,
  createTranslationArtifact,
  createTranslationArtifactObjectKey,
  createTranslationIdentityKey,
  isTranslationArtifactForIdentity,
  normalizeTranslationSourceLanguage,
  resolveTranslationTargetLanguage,
  sha256Hex,
  type TranslationIdentity,
} from './content-translation.js'

const identity: TranslationIdentity = {
  contentId: 'post/with spaces',
  contentRevision: 7,
  sourceContentHash: 'a'.repeat(64),
  sourceLanguage: 'en-US',
  targetLanguage: 'fr',
  providerId: 'provider-a',
  providerModel: 'model-v2',
}

describe('W03 translation domain primitives', () => {
  it('resolves only supported target locales to canonical BCP-47 tags', () => {
    expect(resolveTranslationTargetLanguage('fr')).toEqual({ locale: 'fr', languageTag: 'fr' })
    expect(resolveTranslationTargetLanguage('zh-Hant')).toEqual({ locale: 'tw', languageTag: 'zh-TW' })
    expect(resolveTranslationTargetLanguage('zh-CN')).toEqual({ locale: 'zh', languageTag: 'zh-CN' })
    expect(() => resolveTranslationTargetLanguage('xx')).toThrow('W03_TRANSLATION_UNSUPPORTED_TARGET_LANGUAGE')
  })

  it('normalizes source language tags and preserves undetermined source language', () => {
    expect(normalizeTranslationSourceLanguage('EN_us')).toBe('en-US')
    expect(normalizeTranslationSourceLanguage(undefined)).toBe('und')
    expect(() => normalizeTranslationSourceLanguage('not a language')).toThrow('W03_TRANSLATION_INVALID_SOURCE_LANGUAGE')
  })

  it('requires a direct user action for manual translation', () => {
    expect(() => assertTranslationModeAllowed({
      mode: 'MANUAL',
      userInitiated: false,
      autoTranslationEnabled: false,
      configuredTargetLanguage: null,
      requestedTargetLanguage: 'fr',
    })).toThrow('W03_TRANSLATION_MANUAL_REQUIRES_USER_ACTION')
    expect(() => assertTranslationModeAllowed({
      mode: 'MANUAL',
      userInitiated: true,
      autoTranslationEnabled: false,
      configuredTargetLanguage: null,
      requestedTargetLanguage: 'fr',
    })).not.toThrow()
  })

  it('keeps automatic translation disabled unless the saved preference and target both match', () => {
    const base = {
      mode: 'AUTO' as const,
      userInitiated: false,
      autoTranslationEnabled: false,
      configuredTargetLanguage: 'fr',
      requestedTargetLanguage: 'fr',
    }
    expect(() => assertTranslationModeAllowed(base)).toThrow('W03_TRANSLATION_AUTO_NOT_ENABLED')
    expect(() => assertTranslationModeAllowed({
      ...base,
      autoTranslationEnabled: true,
    })).not.toThrow()
    expect(() => assertTranslationModeAllowed({
      ...base,
      autoTranslationEnabled: true,
      requestedTargetLanguage: 'de',
    })).toThrow('W03_TRANSLATION_AUTO_NOT_ENABLED')
  })

  it('builds deterministic private artifact keys and escapes path segments', () => {
    expect(createTranslationArtifactObjectKey(identity)).toBe(
      'content-translations/post%2Fwith%20spaces/7/' + 'a'.repeat(64) + '/fr/provider-a/model-v2.json',
    )
    expect(createTranslationArtifactObjectKey({ ...identity, providerId: 'provider-b' })).not.toBe(
      createTranslationArtifactObjectKey(identity),
    )
    expect(() => createTranslationArtifactObjectKey({
      ...identity,
      contentRevision: 0,
    })).toThrow('W03_TRANSLATION_INVALID_CONTENT_REVISION')
    expect(() => createTranslationArtifactObjectKey({
      ...identity,
      sourceContentHash: 'not-a-hash',
    })).toThrow('W03_TRANSLATION_INVALID_SOURCE_HASH')
  })

  it('creates a canonical identity that changes on revision, language, or provider model changes', () => {
    const key = createTranslationIdentityKey(identity)
    expect(createTranslationIdentityKey(identity)).toBe(key)
    expect(createTranslationIdentityKey({ ...identity, contentRevision: 8 })).not.toBe(key)
    expect(createTranslationIdentityKey({ ...identity, targetLanguage: 'de' })).not.toBe(key)
    expect(createTranslationIdentityKey({ ...identity, providerModel: 'model-v3' })).not.toBe(key)
    expect(() => createTranslationIdentityKey({ ...identity, targetLanguage: 'en' })).toThrow('W03_TRANSLATION_SOURCE_EQUALS_TARGET')
  })

  it('hashes exact source text as lowercase SHA-256', async () => {
    await expect(sha256Hex('hello')).resolves.toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
  })

  it('creates a versioned artifact without modifying the canonical source', () => {
    const artifact = createTranslationArtifact({
      identity,
      title: 'Bonjour',
      body: 'Texte traduit',
      generatedAt: '2026-12-27T12:00:00Z',
    })
    expect(artifact).toMatchObject({
      schemaVersion: 1,
      contentId: identity.contentId,
      contentRevision: 7,
      sourceContentHash: identity.sourceContentHash,
      targetLanguage: 'fr',
      title: 'Bonjour',
      body: 'Texte traduit',
    })
    expect(artifact.generatedAt).toBe('2026-12-27T12:00:00.000Z')
  })

  it('rejects artifacts from stale revisions or mismatched identities', () => {
    const artifact = createTranslationArtifact({
      identity,
      title: 'Bonjour',
      body: 'Texte traduit',
      generatedAt: '2026-12-27T12:00:00Z',
    })
    expect(isTranslationArtifactForIdentity(artifact, identity)).toBe(true)
    expect(isTranslationArtifactForIdentity(artifact, { ...identity, contentRevision: 8 })).toBe(false)
    expect(isTranslationArtifactForIdentity(artifact, { ...identity, targetLanguage: 'de' })).toBe(false)
    expect(isTranslationArtifactForIdentity({ ...artifact, title: '' }, identity)).toBe(false)
  })
})
