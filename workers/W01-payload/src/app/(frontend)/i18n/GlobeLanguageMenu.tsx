'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { fetchJson } from '../../../lib/client-api.js'
import { getPublicMessage, getPublicLocaleTag, normalizePublicLocale, PUBLIC_LOCALES, setPublicLocaleCookie, type PublicLocale } from './public-locale'

const LANGUAGES = PUBLIC_LOCALES

function normalizeInitialLanguage(locale: string): PublicLocale {
  return normalizePublicLocale(locale)
}

export default function GlobeLanguageMenu({ initialLocale = 'en', reloadOnChange = true }: { initialLocale?: string; reloadOnChange?: boolean }) {
  const [open, setOpen] = useState(false)
  const [selectedLanguage, setSelectedLanguage] = useState(() => normalizeInitialLanguage(initialLocale))
  const t = (key: Parameters<typeof getPublicMessage>[1]) => getPublicMessage(selectedLanguage, key)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  // Persist the user's explicit locale choice; unknown values normalize to English.
  return (
    <div className="relative z-30 inline-flex shrink-0" ref={containerRef}>
      <button
        aria-label={getPublicMessage(selectedLanguage, 'common.chooseLanguage')}
        aria-expanded={open}
        aria-controls={menuId}
        className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-light-border bg-transparent p-0 text-light-primary transition-colors hover:bg-light-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#878a8c] dark:border-dark-border dark:text-dark-primary dark:hover:bg-dark-primary/10 dark:focus-visible:ring-white max-[760px]:h-9 max-[760px]:w-9"
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        title={getPublicMessage(selectedLanguage, 'common.chooseLanguage')}
        type="button"
      >
        <svg aria-hidden="true" fill="none" height="20" viewBox="0 0 24 24" width="20" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
        </svg>
      </button>
      {saveError ? <p className="absolute right-0 top-[calc(100%+8px)] z-[1001] max-w-[min(320px,calc(100vw-24px))] rounded-lg border border-red-300 bg-white px-3 py-2 text-xs text-red-700 shadow dark:border-red-900 dark:bg-[#15202b] dark:text-red-300" role="alert">{saveError}</p> : null}
      {open ? (
        <div aria-label={getPublicMessage(selectedLanguage, 'common.languageMenuLabel')} className="absolute right-0 top-[calc(100%+8px)] z-[1000] grid max-h-[min(360px,calc(100vh-96px))] w-[min(320px,calc(100vw-24px))] grid-cols-2 gap-1 overflow-y-auto rounded-[14px] border border-[#e4e7ec] bg-white p-2 text-[#101828] shadow-[0_12px_32px_rgba(16,24,40,.16)] dark:border-[#38444d] dark:bg-[#15202b] dark:text-[#e7e9ea] max-[760px]:max-h-[min(320px,calc(100vh-80px))]" id={menuId} role="group">
          {LANGUAGES.map((language) => (
            <button
              aria-pressed={selectedLanguage === language.value}
              className={'min-h-[34px] min-w-0 cursor-pointer rounded-lg border-0 bg-transparent px-[9px] py-[7px] text-left text-xs leading-[1.3] text-[#344054] hover:bg-[#f2f4f7] hover:text-[#101828] focus-visible:bg-[#f2f4f7] focus-visible:text-[#101828] focus-visible:outline-none dark:text-[#e7e9ea] dark:hover:bg-[#253341] dark:hover:text-white dark:focus-visible:bg-[#253341] dark:focus-visible:text-white' + (selectedLanguage === language.value ? ' aria-pressed:bg-[#eef4ff] aria-pressed:text-[#1849a9] aria-pressed:font-bold dark:aria-pressed:bg-[#1d3b60] dark:aria-pressed:text-[#c6e2ff]' : '')}
              key={language.value}
              disabled={saving}
              onClick={() => {
                if (saving) return
                setSaving(true)
                setSaveError('')
                void (async () => {
                  try {
                    // Preview/local origins are not trusted W02 browser origins. Keep
                    // their locale choice in the existing first-party cookie; only
                    // canonical production W01 hosts synchronize signed-in accounts.
                    const canSyncAccount = ['luckread.com', 'www.luckread.com', 'mp.luckread.com'].includes(window.location.hostname)
                    if (!canSyncAccount) {
                      setPublicLocaleCookie(language.value, 'guest')
                      setSelectedLanguage(language.value)
                      setOpen(false)
                      if (reloadOnChange) window.location.reload()
                      else setSaving(false)
                      return
                    }
                    // W02 owns the signed-in display-language preference. Anonymous
                    // visitors retain the existing first-party locale cookie only.
                    const currentResult = await fetchJson('https://sso.luckread.com/v1/users/me', {
                      credentials: 'include',
                      cache: 'no-store',
                      headers: { accept: 'application/json' },
                    })
                    const current = currentResult.response
                    if (current.status === 401) {
                      setPublicLocaleCookie(language.value, 'guest')
                      setSelectedLanguage(language.value)
                      setOpen(false)
                      if (reloadOnChange) window.location.reload()
                      else setSaving(false)
                      return
                    }
                    if (!current.ok) throw new Error(t('common.languageLoadFailed'))
                    const etag = current.headers.get('ETag')
                    if (!etag) throw new Error(t('common.languageLoadFailed'))
                    const savedResult = await fetchJson('https://sso.luckread.com/v1/users/me', {
                      method: 'PATCH',
                      credentials: 'include',
                      cache: 'no-store',
                      headers: { accept: 'application/json', 'content-type': 'application/json', 'If-Match': etag },
                      body: JSON.stringify({ locale: getPublicLocaleTag(language.value) }),
                    })
                    const saved = savedResult.response
                    if (saved.status === 412) throw new Error(t('common.languageVersionConflict'))
                    if (!saved.ok) throw new Error(t('common.languageSaveFailed'))
                    setSelectedLanguage(language.value)
                    setOpen(false)
                    setPublicLocaleCookie(language.value, 'account')
                    if (reloadOnChange) window.location.reload()
                    else setSaving(false)
                  } catch (cause) {
                    setSaveError(cause instanceof Error ? cause.message : t('common.languageSaveGeneric'))
                    setSaving(false)
                  }
                })()
              }}
              type="button"
            >
              {saving ? t('common.languageSaving') : language.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
