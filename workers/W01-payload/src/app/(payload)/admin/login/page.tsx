'use client'

import { useEffect, useState } from 'react'

import { fetchJson } from '../../../../lib/client-api.js'

type AdminSessionResponse = {
  data?: {
    canAccessAdmin?: boolean
  }
}

const safeAdminReturnTo = (): string => {
  const requested = new URLSearchParams(window.location.search).get('returnTo')
  const requestedPath = requested?.split(/[?#]/, 1)[0]
  const segments = requestedPath?.split('/') ?? []
  const isAdminPath =
    requestedPath === '/admin' ||
    (requestedPath?.startsWith('/admin/') === true &&
      !segments.some((segment) => segment === '.' || segment === '..'))
  return requested && isAdminPath && !requested.startsWith('//') && !requested.includes('\\')
    ? requested
    : '/admin'
}

export default function AdminLoginPage() {
  const [unavailable, setUnavailable] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    const returnTo = safeAdminReturnTo()
    const loginPath = '/login?returnTo=' + encodeURIComponent(returnTo)

    void fetchJson<AdminSessionResponse>('/api/v1/admin/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { accept: 'application/json' },
    }).then(({ response, data }) => {
      if (!active) return
      if (response.ok && data?.data?.canAccessAdmin === true) {
        window.location.replace(returnTo)
        return
      }
      if (response.status === 401 || response.status === 403) {
        window.location.replace(loginPath)
        return
      }
      setUnavailable(true)
    }).catch(() => {
      if (active) setUnavailable(true)
    })

    return () => {
      active = false
    }
  }, [attempt])

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
      <p role="status">Checking your LuckRead administrator session…</p>
      {unavailable ? (
        <>
          <p role="alert">The identity service is temporarily unavailable. Your CMS access has not been granted.</p>
          <button type="button" onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </button>
        </>
      ) : null}
    </main>
  )
}
