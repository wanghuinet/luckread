import { describe, expect, it, vi } from 'vitest'
import {
  createCloudflareM2M100Provider,
  LUCKREAD_M2M100_LANGUAGE_CODES,
  M2M100_MODEL,
} from './cloudflare-m2m100-provider.js'

describe('Cloudflare M2M100 provider', () => {
  it('maps every LuckRead locale to a model language code', () => {
    expect(Object.keys(LUCKREAD_M2M100_LANGUAGE_CODES)).toHaveLength(53)
    expect(new Set(Object.values(LUCKREAD_M2M100_LANGUAGE_CODES)).size).toBe(52)
    expect(LUCKREAD_M2M100_LANGUAGE_CODES.fil).toBe('tl')
    expect(LUCKREAD_M2M100_LANGUAGE_CODES.no).toBe('no')
    expect(LUCKREAD_M2M100_LANGUAGE_CODES.tw).toBe('zh')
  })

  it('calls the Cloudflare model with explicit source and target language codes', async () => {
    const run = vi.fn(async () => ({ translated_text: 'Bonjour' }))
    const provider = createCloudflareM2M100Provider({ run })
    let startedCalls = 0
    const result = await provider.translate({
      title: 'Hello', body: 'Good morning.', sourceLanguage: 'en-US', targetLanguage: 'fr',
      onModelCallStarted: () => { startedCalls += 1 },
    })
    expect(result).toEqual({ title: 'Bonjour', body: 'Bonjour' })
    expect(run).toHaveBeenCalledTimes(2)
    expect(startedCalls).toBe(2)
    expect(run).toHaveBeenCalledWith(M2M100_MODEL, {
      text: 'Hello', source_lang: 'en', target_lang: 'fr',
    })
  })

  it('does not start body translation when title translation fails', async () => {
    const run = vi.fn(async () => {
      throw new Error('model request failed')
    })
    const provider = createCloudflareM2M100Provider({ run })
    await expect(provider.translate({
      title: 'Hello', body: 'Good morning.', sourceLanguage: 'en', targetLanguage: 'fr',
    })).rejects.toThrow('model request failed')
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('passes the official M2M100 Norwegian language code unchanged', async () => {
    const run = vi.fn(async () => ({ translated_text: 'God morgen' }))
    const provider = createCloudflareM2M100Provider({ run })
    await provider.translate({
      title: 'Hei', body: 'God morgen.', sourceLanguage: 'no', targetLanguage: 'en',
    })
    expect(run).toHaveBeenCalledWith(M2M100_MODEL, {
      text: 'Hei', source_lang: 'no', target_lang: 'en',
    })
  })

  it('chunks long text at bounded Unicode-safe boundaries', async () => {
    const run = vi.fn(async (_model: string, input: Record<string, unknown>) => ({
      translated_text: String(input.text),
    }))
    const provider = createCloudflareM2M100Provider({ run })
    const body = '界'.repeat(1900)
    const result = await provider.translate({
      title: '标题', body, sourceLanguage: 'zh-CN', targetLanguage: 'en',
    })
    expect(result.body).toBe(body)
    expect(run.mock.calls.length).toBeGreaterThan(3)
    for (const [, input] of run.mock.calls) {
      expect(Array.from(String(input.text)).length).toBeLessThanOrEqual(800)
    }
  })

  it('rejects unsupported source/target codes instead of silently guessing', async () => {
    const run = vi.fn()
    const provider = createCloudflareM2M100Provider({ run })
    await expect(provider.translate({
      title: 'Hello', body: 'World', sourceLanguage: 'xx', targetLanguage: 'fr',
    })).rejects.toThrow('W03_TRANSLATION_PROVIDER_UNSUPPORTED_LANGUAGE')
    expect(run).not.toHaveBeenCalled()
  })

  it('rejects malformed model responses and over-limit input', async () => {
    const malformed = createCloudflareM2M100Provider({
      run: vi.fn(async () => ({ translated_text: '' })),
    })
    await expect(malformed.translate({
      title: 'Hello', body: 'World', sourceLanguage: 'en', targetLanguage: 'fr',
    })).rejects.toThrow('W03_TRANSLATION_PROVIDER_RESPONSE_INVALID')

    const bounded = createCloudflareM2M100Provider({ run: vi.fn(async () => ({ translated_text: 'ok' })) })
    await expect(bounded.translate({
      title: 'Hello', body: '界'.repeat(120_001), sourceLanguage: 'zh', targetLanguage: 'en',
    })).rejects.toThrow('W03_TRANSLATION_PROVIDER_INPUT_TOO_LARGE')
  })

  it('estimates exact chunk calls and stays within the 42-call article bound', () => {
    const provider = createCloudflareM2M100Provider({ run: vi.fn() })
    const worstCaseBody = Array.from({ length: 40 }, () => 'a'.repeat(400) + ' ').join('') + 'x'.repeat(344)
    expect(Array.from(worstCaseBody)).toHaveLength(16_384)
    expect(provider.estimateModelCalls?.({ title: 'Title', body: worstCaseBody })).toBe(42)
  })

  it('requires a Workers AI binding', () => {
    expect(() => createCloudflareM2M100Provider(null as never))
      .toThrow('W03_TRANSLATION_AI_BINDING_REQUIRED')
  })
})
