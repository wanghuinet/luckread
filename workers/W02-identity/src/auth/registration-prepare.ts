import type {
  RegistrationIdentity,
  RegistrationRollbackStore,
} from './registration-rollback-store.js'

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
    readonly code: 'INVALID_INPUT' | 'CONFLICT' | 'SERVICE_UNAVAILABLE',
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
  const userAgent = original.headers.get('user-agent')
  if (userAgent) headers.set('user-agent', userAgent)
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

export async function prepareRegistrationIdentity(input: {
  request: Request
  body: RegistrationPrepareInput
  authHandler: AuthHandler
  store: RegistrationRollbackStore
}): Promise<RegistrationPrepareResult> {
  const email = input.body.email.trim().toLowerCase()
  const username = input.body.username.trim()
  const password = input.body.password
  if (
    !email || email.length > 254 ||
    !username || username.length > 64 ||
    typeof password !== 'string' || password.length < 15 || password.length > 256
  ) {
    throw new RegistrationPrepareError('INVALID_INPUT', 'invalid registration prepare request')
  }
  const command = { email, username, password }
  let signUpResponse: Response
  let signUpPayload: unknown
  try {
    signUpResponse = await input.authHandler(authRequest(input.request, 'sign-up/email', {
      email,
      name: username,
      username,
      password,
    }))
    signUpPayload = await readJson(signUpResponse)
  } catch {
    throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration identity preparation unavailable')
  }
  if (!signUpResponse.ok) {
    throw new RegistrationPrepareError('CONFLICT', 'registration identity is unavailable')
  }
  const proposedUserId = userIdFrom(signUpPayload)
  if (!proposedUserId) {
    throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration identity response invalid')
  }

  let confirmation
  try {
    confirmation = await input.store.confirmIdentity({ userId: proposedUserId, email })
  } catch {
    // Keep the cross-worker boundary to one call. If a new identity was created
    // but could not be confirmed, use W02's own guarded store rollback here.
    try {
      await input.store.rollback({ userId: proposedUserId, email, username })
    } catch {
      // The pending identity remains recoverable by a credential-proven retry.
    }
    throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration identity confirmation unavailable')
  }

  const byId = confirmation.identityById
  if (byId && matchesRegistration(byId, command)) {
    return { userId: byId.id, accountState: byId.accountState, resumed: false }
  }

  const existing = confirmation.identityByEmail
  if (!byId && !existing) {
    try {
      await input.store.rollback({ userId: proposedUserId, email, username })
    } catch {
      // A missing or mismatched row remains fail-closed; never broaden rollback.
    }
    throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration identity confirmation unavailable')
  }
  if (
    !existing ||
    existing.id === proposedUserId ||
    !matchesRegistration(existing, command) ||
    existing.accountState !== 'PENDING_VERIFICATION' ||
    existing.emailVerified
  ) {
    throw new RegistrationPrepareError('CONFLICT', 'registration identity is unavailable')
  }

  let signInResponse: Response
  let signInPayload: unknown
  try {
    signInResponse = await input.authHandler(authRequest(input.request, 'sign-in/email', {
      email,
      password,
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

  return { userId: existing.id, accountState: existing.accountState, resumed: true }
}
