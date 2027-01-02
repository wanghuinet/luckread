'use client'

import { FormEvent, useState } from 'react'

import { fetchJson, getApiErrorMessage, jsonHeaders } from '../../../../lib/client-api.js'

type AdminLoginResponse = {
  data?: { challengeRequired?: boolean; methods?: string[] }
  error?: { message?: string }
}

export default function AdminLoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const { response, data } = await fetchJson<AdminLoginResponse>('https://sso.luckread.com/v1/auth/login', {
        method: 'POST',
        headers: jsonHeaders(),
        credentials: 'include',
        body: JSON.stringify({ identity: email.trim(), credential: password }),
      })
      if (!response.ok) { setError(getApiErrorMessage(data, 'Authentication failed')); return }
      // Better Auth returns HTTP 202 for a pending MFA challenge. It is not an
      // authenticated session; finish the existing W02 challenge before
      // returning to Payload Admin.
      if (data?.data?.challengeRequired === true) {
        window.location.assign('/login/two-factor?returnTo=%2Fadmin')
        return
      }
      window.location.assign('/admin')
    } catch { setError('Authentication service unavailable') } finally { setBusy(false) }
  }

  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <form onSubmit={submit} style={{ width: '100%', maxWidth: 420, display: 'grid', gap: 16 }}>
        <h1>LuckRead Admin</h1>
        <label>Email<input autoComplete='email' required type='email' value={email} onChange={event => setEmail(event.target.value)} /></label>
        <label>Password<input autoComplete='current-password' required type='password' value={password} onChange={event => setPassword(event.target.value)} /></label>
        {error ? <p role='alert'>{error}</p> : null}
        <button disabled={busy} type='submit'>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  )
}
