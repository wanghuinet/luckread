import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Modal, Text, TouchableOpacity, View } from 'react-native'
import { useRouter } from 'expo-router'
import { apiRequest, createIdempotencyKey, getApiErrorMessage } from '~/lib/api-client'
import { LOCALE_MANIFEST } from '../../packages/i18n/src/index.js'

type TranslationPayload = {
  translatedTitle?: string
  translatedBody?: string
  sourceLanguage?: string
  targetLanguage?: string
}

type TranslationResponse = {
  data?: TranslationPayload | null
  error?: { code?: string; message?: string }
}

type LanguageChoice = 'source' | 'target'

export default function ManualContentTranslation({
  contentId,
  title,
  viewerId,
  disabled = false,
}: {
  contentId: string
  title: string
  viewerId: string | null
  disabled?: boolean
}) {
  const router = useRouter()
  const [sourceLanguage, setSourceLanguage] = useState('')
  const [targetLanguage, setTargetLanguage] = useState('')
  const [choosing, setChoosing] = useState<LanguageChoice | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [translated, setTranslated] = useState<TranslationPayload | null>(null)

  const chooseLanguage = (tag: string) => {
    if (choosing === 'source') setSourceLanguage(tag)
    if (choosing === 'target') setTargetLanguage(tag)
    setTranslated(null)
    setMessage('')
    setChoosing(null)
  }

  const translate = async () => {
    if (disabled || busy) return
    if (!viewerId) {
      router.push(('/login?returnTo=' + encodeURIComponent('/post/' + contentId)) as never)
      return
    }
    if (!sourceLanguage || !targetLanguage || sourceLanguage === targetLanguage) {
      setMessage('Choose different original and target languages.')
      return
    }
    setBusy(true)
    setMessage('')
    setTranslated(null)
    try {
      const base = '/contents/' + encodeURIComponent(contentId) + '/translations'
      const query = '?sourceLanguage=' + encodeURIComponent(sourceLanguage)
      const cached = await apiRequest<TranslationResponse>(
        base + '/' + encodeURIComponent(targetLanguage) + query,
        { method: 'GET', cache: 'no-store' },
      )
      if (cached.response.status === 401) {
        router.push(('/login?returnTo=' + encodeURIComponent('/post/' + contentId)) as never)
        return
      }
      if (!cached.response.ok) {
        setMessage(getApiErrorMessage(cached.data, 'Translation is temporarily unavailable.', cached.response.status))
        return
      }
      const cachedPayload = cached.data as TranslationResponse
      if (cachedPayload?.data?.translatedBody) {
        setTranslated(cachedPayload.data)
        return
      }
      const generated = await apiRequest<TranslationResponse>(base, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': 'content-translation:' + contentId + ':' + sourceLanguage + ':' + targetLanguage + ':' + createIdempotencyKey(),
        },
        body: JSON.stringify({ sourceLanguage, targetLanguage, mode: 'MANUAL' }),
      })
      if (generated.response.status === 401) {
        router.push(('/login?returnTo=' + encodeURIComponent('/post/' + contentId)) as never)
        return
      }
      const generatedPayload = generated.data as TranslationResponse
      if (!generated.response.ok || !generatedPayload?.data?.translatedBody) {
        setMessage(getApiErrorMessage(generated.data, 'Translation is temporarily unavailable.', generated.response.status))
        return
      }
      setTranslated(generatedPayload.data)
    } catch {
      setMessage('Translation is temporarily unavailable.')
    } finally {
      setBusy(false)
    }
  }

  const selectedSource = LOCALE_MANIFEST.locales.find((item) => item.tag === sourceLanguage)
  const selectedTarget = LOCALE_MANIFEST.locales.find((item) => item.tag === targetLanguage)

  return (
    <View className="mx-4 my-3 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
      <Text className="mb-3 text-sm font-bold text-neutral-900 dark:text-white">Translate this content</Text>
      <View className="flex-row gap-2">
        <TouchableOpacity
          accessibilityRole="button"
          className="min-h-11 flex-1 justify-center rounded-xl bg-neutral-100 px-3 dark:bg-neutral-900"
          onPress={() => setChoosing('source')}
        >
          <Text className="text-xs text-neutral-500">Original language</Text>
          <Text className="mt-1 text-sm font-semibold text-neutral-900 dark:text-white">{selectedSource?.label ?? 'Choose language'}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          className="min-h-11 flex-1 justify-center rounded-xl bg-neutral-100 px-3 dark:bg-neutral-900"
          onPress={() => setChoosing('target')}
        >
          <Text className="text-xs text-neutral-500">Translate into</Text>
          <Text className="mt-1 text-sm font-semibold text-neutral-900 dark:text-white">{selectedTarget?.label ?? 'Choose language'}</Text>
        </TouchableOpacity>
      </View>
      <TouchableOpacity
        accessibilityRole="button"
        disabled={disabled || busy || !sourceLanguage || !targetLanguage || sourceLanguage === targetLanguage}
        onPress={() => void translate()}
        className="mt-3 min-h-11 items-center justify-center rounded-full bg-sky-500 px-4 py-2 disabled:opacity-50"
      >
        {busy ? <ActivityIndicator color="#ffffff" /> : <Text className="font-bold text-white">Translate</Text>}
      </TouchableOpacity>
      {message ? <Text accessibilityRole="alert" className="mt-2 text-sm text-rose-600">{message}</Text> : null}
      {translated?.translatedBody ? (
        <View className="mt-4 rounded-xl bg-neutral-100 p-4 dark:bg-neutral-900">
          <Text className="mb-2 text-xs font-bold uppercase tracking-wide text-sky-600">Translation</Text>
          <Text className="mb-2 text-base font-bold text-neutral-900 dark:text-white">{translated.translatedTitle ?? title}</Text>
          <Text className="text-sm leading-6 text-neutral-800 dark:text-neutral-200">{translated.translatedBody}</Text>
        </View>
      ) : null}
      <Modal visible={choosing !== null} transparent animationType="slide" onRequestClose={() => setChoosing(null)}>
        <View className="flex-1 justify-end bg-black/50">
          <View className="max-h-[75%] rounded-t-3xl bg-white p-4 dark:bg-neutral-950">
            <View className="mb-3 flex-row items-center justify-between">
              <Text className="text-lg font-bold text-neutral-900 dark:text-white">{choosing === 'source' ? 'Choose original language' : 'Choose target language'}</Text>
              <TouchableOpacity onPress={() => setChoosing(null)}><Text className="px-2 py-1 text-sky-600">Close</Text></TouchableOpacity>
            </View>
            <FlatList
              data={LOCALE_MANIFEST.locales}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <TouchableOpacity className="border-b border-neutral-100 py-3 dark:border-neutral-800" onPress={() => chooseLanguage(item.tag)}>
                  <Text className="text-base text-neutral-900 dark:text-white">{item.label} ({item.tag})</Text>
                </TouchableOpacity>
              )}
            />
          </View>
        </View>
      </Modal>
    </View>
  )
}
