const REPOSITORY = 'wanghuinet/luckread'
const WORKFLOW_REF = 'wanghuinet/luckread/.github/workflows/l7-initial-admin-bootstrap.yml@refs/heads/main'
const OIDC_ISSUER = 'https://token.actions.githubusercontent.com'
const OIDC_AUDIENCE = 'luckread-w02-l7-bootstrap'
const EXPECTED_ACTOR = 'wanghuinet'
const CLOCK_SKEW_SECONDS = 60

export class L7BootstrapWorkflowIdentityError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'L7BootstrapWorkflowIdentityError'
  }
}

const decodeBase64Url = (value: string): Uint8Array => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)
  const binary = atob(normalized)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

const decodeJson = <T>(value: string): T => {
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T
  } catch {
    throw new L7BootstrapWorkflowIdentityError('OIDC_INVALID', 'GitHub workflow identity token is malformed')
  }
}

export async function verifyL7InitialAdminWorkflowIdentity(
  token: string,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<{ runId: string; actor: string }> {
  if (typeof token !== 'string' || token.length < 100 || token.length > 8192) {
    throw new L7BootstrapWorkflowIdentityError('OIDC_INVALID', 'GitHub workflow identity token is missing or malformed')
  }

  const pieces = token.split('.')
  if (pieces.length !== 3) {
    throw new L7BootstrapWorkflowIdentityError('OIDC_INVALID', 'GitHub workflow identity token is malformed')
  }
  const header = decodeJson<{ alg?: string; kid?: string }>(pieces[0])
  const claims = decodeJson<Record<string, unknown>>(pieces[1])
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new L7BootstrapWorkflowIdentityError('OIDC_INVALID', 'GitHub workflow identity token algorithm is not accepted')
  }

  const nowSeconds = Math.floor(now.getTime() / 1000)
  const issuedAt = Number(claims.iat)
  const expiresAt = Number(claims.exp)
  const notBefore = Number(claims.nbf)
  if (
    claims.iss !== OIDC_ISSUER ||
    claims.aud !== OIDC_AUDIENCE ||
    !Number.isFinite(issuedAt) ||
    !Number.isFinite(expiresAt) ||
    !Number.isFinite(notBefore) ||
    issuedAt > nowSeconds + CLOCK_SKEW_SECONDS ||
    notBefore > nowSeconds + CLOCK_SKEW_SECONDS ||
    expiresAt <= nowSeconds - CLOCK_SKEW_SECONDS ||
    expiresAt <= issuedAt ||
    expiresAt - issuedAt > 10 * 60
  ) {
    throw new L7BootstrapWorkflowIdentityError('OIDC_INVALID', 'GitHub workflow identity token claims are not accepted')
  }

  if (
    claims.repository !== REPOSITORY ||
    claims.repository_owner !== 'wanghuinet' ||
    claims.actor !== EXPECTED_ACTOR ||
    claims.ref !== 'refs/heads/main' ||
    claims.ref_type !== 'branch' ||
    claims.event_name !== 'workflow_dispatch' ||
    claims.workflow_ref !== WORKFLOW_REF ||
    claims.environment !== 'l7-initial-admin-bootstrap' ||
    claims.ref_protected !== 'true' ||
    typeof claims.run_id !== 'string' ||
    !/^\\d+$/.test(claims.run_id)
  ) {
    throw new L7BootstrapWorkflowIdentityError(
      'OIDC_FORBIDDEN',
      'request did not originate from the fixed L7 bootstrap workflow dispatched by the repository owner on protected main',
    )
  }

  const jwksResponse = await fetcher(OIDC_ISSUER + '/.well-known/jwks', {
    headers: { accept: 'application/json' },
    cache: 'no-store',
  })
  if (!jwksResponse.ok) {
    throw new L7BootstrapWorkflowIdentityError('OIDC_UNAVAILABLE', 'GitHub identity key service is unavailable')
  }
  const jwks = await jwksResponse.json() as { keys?: JsonWebKey[] }
  const jwk = (jwks.keys ?? []).find((key) => (key as JsonWebKey & { kid?: string }).kid === header.kid)
  if (!jwk) {
    throw new L7BootstrapWorkflowIdentityError('OIDC_INVALID', 'GitHub identity signing key is not recognized')
  }

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const signatureBytes = decodeBase64Url(pieces[2])
  const signatureBuffer = new ArrayBuffer(signatureBytes.byteLength)
  new Uint8Array(signatureBuffer).set(signatureBytes)
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    signatureBuffer,
    new TextEncoder().encode(pieces[0] + '.' + pieces[1]),
  )
  if (!valid) {
    throw new L7BootstrapWorkflowIdentityError('OIDC_INVALID', 'GitHub workflow identity signature is invalid')
  }

  return { runId: claims.run_id, actor: EXPECTED_ACTOR }
}
