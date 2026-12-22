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


export async function prepareRegistrationIdentity(input: {
  request: Request
  body: RegistrationPrepareInput
  authHandler: AuthHandler
  store: RegistrationRollbackStore
  ensureBaseRole?: (userId: string) => Promise<void>
}): Promise<RegistrationPrepareResult> {
  const email = input.body.email.trim().toLowerCase()
  const usernameCandidate = normalizeUsernameCandidate(input.body.username)
  const username = usernameCandidate?.normalized ?? ''
  const password = input.body.password
  if (
    !email || email.length > 254 ||
    !usernameCandidate || isReservedUsername(username) ||
    typeof password !== 'string' || password.length < 15 || password.length > 256
  ) {
    throw new RegistrationPrepareError('INVALID_INPUT', 'invalid registration prepare request')
  }
  const command = { email, username, password }

  // Check the authoritative W02 store before invoking Better Auth sign-up.
  // This prevents a duplicate-signup response from being mistaken for a new ID.
  let existingIdentity: RegistrationIdentity | null
  try {
    existingIdentity = await input.store.findIdentityByEmail(email)
  } catch {
    throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration identity lookup unavailable')
  }
  if (existingIdentity) {
    const resumed = await provePendingIdentityPassword({
      request: input.request,
      identity: existingIdentity,
      body: command,
      authHandler: input.authHandler,
    })
    // A prior post-commit role hook may have failed while its compensation
    // was unavailable. Reconcile the deterministic L1 assignment on a
    // credential-proven retry before allowing registration to continue.
    if (input.ensureBaseRole) await input.ensureBaseRole(resumed.userId)
    return resumed
  }

  let signUpResponse: Response
  let signUpPayload: unknown
  const resumeAfterUncertainSignup = async (): Promise<RegistrationPrepareResult | null> => {
    let recoveredIdentity: RegistrationIdentity | null
    try {
      recoveredIdentity = await input.store.findIdentityByEmail(email)
    } catch {
      throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration identity recovery unavailable')
    }
    if (!recoveredIdentity) return null
    const resumed = await provePendingIdentityPassword({
      request: input.request,
      identity: recoveredIdentity,
      body: command,
      authHandler: input.authHandler,
    })
    if (input.ensureBaseRole) await input.ensureBaseRole(resumed.userId)
    return resumed
  }

  try {
    signUpResponse = await input.authHandler(authRequest(input.request, 'sign-up/email', {
      email,
      name: usernameCandidate.display,
      username,
      password,
    }))
    signUpPayload = await readJson(signUpResponse)
  } catch {
    // The Better Auth core transaction may have committed before a post-commit
    // database hook failed or the response was lost. Resolve by email and prove
    // the password before deciding whether a pending identity can be resumed.
    const recovered = await resumeAfterUncertainSignup()
    if (recovered) return recovered
    throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration identity preparation unavailable')
  }
  if (!signUpResponse.ok) {
    if (signUpResponse.status === 403 || errorCode(signUpPayload) === 'INVALID_ORIGIN') {
      throw new RegistrationPrepareError('INVALID_ORIGIN', 'registration origin is not trusted')
    }
    // Only an ambiguous server outcome or a concurrent-create conflict can
    // justify recovery. Respect explicit throttling and validation rejections.
    if (signUpResponse.status === 409 || signUpResponse.status >= 500) {
      const recovered = await resumeAfterUncertainSignup()
      if (recovered) return recovered
    }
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

  const byEmail = confirmation.identityByEmail
  if (!byId && !byEmail) {
    try {
      await input.store.rollback({ userId: proposedUserId, email, username })
    } catch {
      // A missing or mismatched row remains fail-closed; never broaden rollback.
    }
    throw new RegistrationPrepareError('SERVICE_UNAVAILABLE', 'registration identity confirmation unavailable')
  }
  if (byEmail && byEmail.id !== proposedUserId) {
    return provePendingIdentityPassword({
      request: input.request,
      identity: byEmail,
      body: command,
      authHandler: input.authHandler,
    })
  }
  throw new RegistrationPrepareError('CONFLICT', 'registration identity is unavailable')
}
