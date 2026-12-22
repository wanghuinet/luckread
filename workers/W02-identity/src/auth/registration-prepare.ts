import type {
  RegistrationIdentity,
  RegistrationRollbackStore,
} from './registration-rollback-store.js'
import { isReservedUsername, normalizeUsernameCandidate } from './username-policy.js'

export type RegistrationPrepareInput = {
  email: string
  username: string
  password: string
}

export type RegistrationPrepareResult = {
  userId: string
  accountState: string
  resumed: boolean
}

export class RegistrationPrepareError extends Error {
  constructor(
    readonly code: 'INVALID_INPUT' | 'INVALID_ORIGIN' | 'CONFLICT' | 'SERVICE_UNAVAILABLE',
    message: string,
  ) {
    super(message)
    this.name = 'RegistrationPrepareError'
  }
}

type AuthHandler = (request: Request) => Promise<Response>

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function errorCode(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const nested = isRecord(payload.error) ? payload.error : payload
  return typeof nested.code === 'string' ? nested.code : null
}

function userIdFrom(payload: unknown): string | null {
  if (!isRecord(payload) || !isRecord(payload.user)) return null
  return typeof payload.user.id === 'string' && payload.user.id.length > 0
    ? payload.user.id
    : null
}

function matchesRegistration(identity: RegistrationIdentity, input: RegistrationPrepareInput): boolean {
  return identity.email.trim().toLowerCase() === input.email.trim().toLowerCase() &&
    identity.username?.trim() === input.username.trim()
}

function authRequest(
  original: Request,
  path: 'sign-up/email' | 'sign-in/email' | 'sign-out',
  body?: Record<string, unknown>,
  cookie?: string,
): Request {
  const headers = new Headers({ 'content-type': 'application/json' })
  const origin = original.headers.get('origin') ?? new URL(original.url).origin
  headers.set('origin', origin)
  for (const name of ['user-agent', 'x-forwarded-for', 'cf-connecting-ip', 'cf-ray', 'accept-language', 'referer']) {
    const value = original.headers.get(name)
    if (value) headers.set(name, value)
  }
  if (cookie) headers.set('cookie', cookie)
  return new Request(new URL(`/api/auth/${path}`, original.url), {
    method: 'POST',
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
}

async function revokeUnexpectedSuccessfulSignIn(
  original: Request,
  handler: AuthHandler,
  response: Response,
): Promise<void> {
  if (!response.ok) return
  const headerBag = response.headers as Headers & { getSetCookie?: () => string[] }
  const setCookies = headerBag.getSetCookie?.() ?? []
  if (setCookies.length === 0) {
    const singleCookie = response.headers.get('set-cookie')
    if (singleCookie) setCookies.push(singleCookie)
  }
  if (setCookies.length === 0) return
  const cookie = setCookies
    .flatMap((value) => value.split(/,(?=\s*[^;,=\s]+=)/))
    .map((part) => part.split(';', 1)[0].trim())
    .filter(Boolean)
    .join('; ')
  if (!cookie) return
  try {
    await handler(authRequest(original, 'sign-out', undefined, cookie))
  } catch {
    // The recovery is rejected regardless; never return a session to W01.
  }
}

async function provePendingIdentityPassword(input: {
  request: Request
  identity: RegistrationIdentity
  body: RegistrationPrepareInput
  authHandler: AuthHandler
}): Promise<RegistrationPrepareResult> {
  if (
    !matchesRegistration(input.identity, input.body) ||
    input.identity.accountState !== 'PENDING_VERIFICATION' ||
    input.identity.emailVerified
  ) {
    throw new RegistrationPrepareError('CONFLICT', 'registration identity is unavailable')
  }

  let signInResponse: Response
  let signInPayload: unknown
  try {
    signInResponse = await input.authHandler(authRequest(input.request, 'sign-in/email', {
      email: input.body.email.trim().toLowerCase(),
      password: input.body.password,
    }))
    signInPayload = await readJson(signInResponse)
  } catch {
    throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration credential verification unavailable')
  }

  if (signInResponse.ok) {
    await revokeUnexpectedSuccessfulSignIn(input.request, input.authHandler, signInResponse)
  }
  if (signInResponse.status !== 403 || errorCode(signInPayload) !== 'EMAIL_NOT_VERIFIED') {
    throw new RegistrationPrepareError('CONFLICT', 'registration identity is unavailable')
  }

  return {
    userId: input.identity.id,
    accountState: input.identity.accountState,
    resumed: true,
  }
}


/**
 * Recovery-only proof. Unlike prepareRegistrationIdentity, this path never
 * signs up, confirms, rolls back, or mutates an identity. A missing identity
 * is an unavailable recovery target, not permission to create a replacement.
 */
