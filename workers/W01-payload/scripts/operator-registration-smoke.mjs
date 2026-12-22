#!/usr/bin/env node
/**
 * Controlled production registration smoke client.
 *
 * Reads the exact registration JSON DTO from stdin. The internal operator token
 * and Turnstile response are read only from process environment and are never
 * printed or forwarded to W02. This client is intentionally not browser code.
 *
 * Required environment:
 *   LUCKREAD_REGISTRATION_INTERNAL_TEST_TOKEN
 *   LUCKREAD_REGISTRATION_CONFIRM=SEND
 * Optional:
 *   LUCKREAD_TURNSTILE_RESPONSE
 *
 * Usage:
 *   cat registration-request.json | node scripts/operator-registration-smoke.mjs
 */
import { randomUUID } from 'node:crypto'

const origin = 'https://luckread.com'
const token = process.env.LUCKREAD_REGISTRATION_INTERNAL_TEST_TOKEN
const confirmation = process.env.LUCKREAD_REGISTRATION_CONFIRM
const turnstileResponse = process.env.LUCKREAD_TURNSTILE_RESPONSE

function fail(message) {
  console.error(message)
  process.exitCode = 1
}

if (confirmation !== 'SEND') {
  fail('Refusing to send: set LUCKREAD_REGISTRATION_CONFIRM=SEND explicitly.')
} else if (typeof token !== 'string' || Buffer.byteLength(token, 'utf8') < 32 || Buffer.byteLength(token, 'utf8') > 512) {
  fail('Refusing to send: a valid operator token is required in LUCKREAD_REGISTRATION_INTERNAL_TEST_TOKEN.')
} else if (typeof turnstileResponse !== 'string' || turnstileResponse.length < 1 || turnstileResponse.length > 2048) {
  fail('Refusing to send: a fresh Turnstile response is required in LUCKREAD_TURNSTILE_RESPONSE.')
} else {
  let raw = ''
  for await (const chunk of process.stdin) {
    raw += chunk
    if (Buffer.byteLength(raw, 'utf8') > 8192) {
      fail('Registration input exceeds 8192 bytes.')
      break
    }
  }

  if (!process.exitCode) {
    let registration
    try {
      registration = JSON.parse(raw)
    } catch {
      fail('stdin must contain one valid registration JSON object.')
    }

    if (!process.exitCode) {
      if (!registration || typeof registration !== 'object' || Array.isArray(registration) ||
          registration.identityType !== 'email' ||
          typeof registration.identity !== 'string' || !registration.identity.trim() ||
          typeof registration.credential !== 'string' ||
          typeof registration.username !== 'string' || !registration.username.trim() ||
          registration.consent?.purpose !== 'ACCOUNT_REGISTRATION' ||
          typeof registration.consent?.policyVersion !== 'string' || !registration.consent.policyVersion.trim()) {
        fail('Registration JSON must match the current email registration DTO, including credential, username and consent policy version.')
      } else {
        const headers = {
          'content-type': 'application/json',
          'x-luckread-internal-registration-token': token,
          'idempotency-key': randomUUID(),
        }
        if (typeof turnstileResponse === 'string' && turnstileResponse.length > 0) {
          headers['x-captcha-response'] = turnstileResponse
        }

        try {
          const registered = await fetch(origin + '/api/v1/auth/register', {
            method: 'POST',
            headers,
            body: JSON.stringify(registration),
            redirect: 'manual',
            signal: AbortSignal.timeout(25_000),
          })
          if (!registered.ok) {
            let code = 'UNKNOWN'
            try {
              const payload = await registered.clone().json()
              const candidate = payload?.error?.code
              if (typeof candidate === 'string' && /^[A-Z0-9_.-]{1,80}$/.test(candidate)) code = candidate
            } catch {}
            fail('Registration request failed: HTTP ' + registered.status + ' (' + code + '). No response body or identity data was printed.')
          } else {
            console.log('Registration accepted: HTTP ' + registered.status + '.')
            const verification = await fetch(origin + '/api/v1/auth/verification/send', {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-luckread-internal-registration-token': token,
              },
              body: JSON.stringify({ identity: registration.identity.trim().toLowerCase() }),
              redirect: 'manual',
              signal: AbortSignal.timeout(15_000),
            })
            if (!verification.ok) {
              let code = 'UNKNOWN'
              try {
                const payload = await verification.clone().json()
                const candidate = payload?.error?.code
                if (typeof candidate === 'string' && /^[A-Z0-9_.-]{1,80}$/.test(candidate)) code = candidate
              } catch {}
              fail('Verification-send request failed: HTTP ' + verification.status + ' (' + code + '). Registration may already exist; do not retry with a new identity blindly.')
            } else {
              console.log('Verification-send request accepted: HTTP ' + verification.status + '. Provider acceptance and inbox delivery are not proven by this response.')
            }
          }
        } catch (error) {
          fail('Operator request failed: ' + (error instanceof Error ? error.name : 'UNKNOWN') + '. Check the request outcome before retrying.')
        }
      }
    }
  }
}
