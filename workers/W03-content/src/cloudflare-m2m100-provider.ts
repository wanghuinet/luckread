import type { TranslationProvider } from './content-translation-service.js'

/** Cloudflare Workers AI binding surface used by the adapter and deterministic tests. */
export type WorkersAI = Readonly<{
  run(model: string, input: Record<string, unknown>): Promise<unknown>
}>

export type SourceLanguageDetector = Readonly<{
  detectLanguage(text: string): Promise<Readonly<{ language: string; confidence: number }>>
}>

export const M2M100_MODEL = '@cf/meta/m2m100-1.2b'
export const M2M100_PROVIDER_ID = 'cloudflare-workers-ai'

/**
 * LuckRead locale IDs/tags mapped to the language codes accepted by M2M100.
 * The two non-identical product locale mappings are Filipino -> Tagalog (tl)
 * and Norwegian -> Norwegian Bokmål (nb); Traditional Chinese shares zh.
 */
export const LUCKREAD_M2M100_LANGUAGE_CODES = Object.freeze({
  en: 'en', zh: 'zh', tw: 'zh', es: 'es', fr: 'fr', de: 'de', pt: 'pt',
  ja: 'ja', ko: 'ko', ar: 'ar', hi: 'hi', id: 'id', tr: 'tr', ru: 'ru',
  vi: 'vi', it: 'it', pl: 'pl', nl: 'nl', th: 'th', fa: 'fa', bn: 'bn',
  ur: 'ur', ms: 'ms', fil: 'tl', sv: 'sv', no: 'nb', he: 'he', el: 'el',
  sq: 'sq', az: 'az', bg: 'bg', my: 'my', km: 'km', ca: 'ca', ceb: 'ceb',
  hr: 'hr', cs: 'cs', da: 'da', et: 'et', fi: 'fi', hu: 'hu', is: 'is',
  ga: 'ga', jv: 'jv', kk: 'kk', lv: 'lv', lt: 'lt', ro: 'ro', sk: 'sk',
  sl: 'sl', sw: 'sw', uk: 'uk', uz: 'uz',
} as const)

export type LuckReadTranslationLocale = keyof typeof LUCKREAD_M2M100_LANGUAGE_CODES

const MAX_CHUNK_CODE_POINTS = 800
const MAX_TRANSLATION_CODE_POINTS = 120_000
const MODEL_TIMEOUT_MS = 20_000

const normalizeLanguageCode = (value: string): string => {
  const normalized = value.trim().replace(/_/g, '-').toLowerCase()
  const base = normalized.split('-')[0] ?? ''
  const aliases: Record<string, string> = {
    fil: 'tl',
    no: 'nb',
    tw: 'zh',
  }
  const code = aliases[base] ?? base
  if (!Object.values(LUCKREAD_M2M100_LANGUAGE_CODES).includes(code as never)) {
    throw new Error('W03_TRANSLATION_PROVIDER_UNSUPPORTED_LANGUAGE')
  }
  return code
}

const splitText = (value: string): string[] => {
  const points = Array.from(value)
  if (points.length > MAX_TRANSLATION_CODE_POINTS) {
    throw new Error('W03_TRANSLATION_PROVIDER_INPUT_TOO_LARGE')
  }
  const chunks: string[] = []
  let offset = 0
  while (offset < points.length) {
    let end = Math.min(offset + MAX_CHUNK_CODE_POINTS, points.length)
    if (end < points.length) {
      // Prefer a sentence/paragraph boundary, then a whitespace boundary.
      let boundary = -1
      for (let i = end - 1; i >= offset + Math.floor(MAX_CHUNK_CODE_POINTS / 2); i -= 1) {
        if (/[.!?。！？\n]/u.test(points[i] ?? '')) { boundary = i + 1; break }
      }
      if (boundary < 0) {
        for (let i = end - 1; i >= offset + Math.floor(MAX_CHUNK_CODE_POINTS / 2); i -= 1) {
          if (/\s/u.test(points[i] ?? '')) { boundary = i + 1; break }
        }
      }
      if (boundary > offset) end = boundary
    }
    chunks.push(points.slice(offset, end).join(''))
    offset = end
  }
  return chunks
}

const withTimeout = async <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('W03_TRANSLATION_PROVIDER_TIMEOUT')), MODEL_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

const translateText = async (
  ai: WorkersAI,
  text: string,
  sourceLanguage: string,
  targetLanguage: string,
): Promise<string> => {
  if (!text.trim()) return text
  const sourceLang = normalizeLanguageCode(sourceLanguage)
  const targetLang = normalizeLanguageCode(targetLanguage)
  if (sourceLang === targetLang) throw new Error('W03_TRANSLATION_SOURCE_EQUALS_TARGET')
  const output: string[] = []
  for (const chunk of splitText(text)) {
    const response = await withTimeout(ai.run(M2M100_MODEL, {
      text: chunk,
      source_lang: sourceLang,
      target_lang: targetLang,
    }))
    if (!response || typeof response !== 'object' ||
        typeof (response as Record<string, unknown>).translated_text !== 'string' ||
        !(response as Record<string, unknown>).translated_text) {
      throw new Error('W03_TRANSLATION_PROVIDER_RESPONSE_INVALID')
    }
    output.push((response as { translated_text: string }).translated_text)
  }
  return output.join('')
}

/**
 * Detection remains injected from W03's separately governed detector boundary.
 * This adapter owns only M2M100 translation and does not guess a source language.
 */
export function createCloudflareM2M100Provider(
  ai: WorkersAI,
  detector: SourceLanguageDetector,
): TranslationProvider {
  if (!ai || typeof ai.run !== 'function') throw new TypeError('W03_TRANSLATION_AI_BINDING_REQUIRED')
  if (!detector || typeof detector.detectLanguage !== 'function') {
    throw new TypeError('W03_TRANSLATION_LANGUAGE_DETECTOR_REQUIRED')
  }
  return {
    id: M2M100_PROVIDER_ID,
    model: M2M100_MODEL,
    detectLanguage: (text) => detector.detectLanguage(text),
    async translate(input) {
      const sourceLanguage = normalizeLanguageCode(input.sourceLanguage)
      const targetLanguage = normalizeLanguageCode(input.targetLanguage)
      const [title, body] = await Promise.all([
        translateText(ai, input.title, sourceLanguage, targetLanguage),
        translateText(ai, input.body, sourceLanguage, targetLanguage),
      ])
      return { title, body }
    },
  }
}
