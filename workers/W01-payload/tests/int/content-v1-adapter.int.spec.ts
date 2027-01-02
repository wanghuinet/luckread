import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('v1 content adapter', () => {
  const route = readFileSync(
    resolve(process.cwd(), 'src/app/api/v1/contents/[contentId]/route.ts'),
    'utf8',
  )

  it('delegates content mutations to W03 without duplicating persistence logic', () => {
    expect(route).toContain('resolveContentWritePrincipal')
    expect(route).toContain('callW03Content')
    expect(route).toContain("method: 'PATCH'")
    expect(route).toContain("method: 'DELETE'")
    expect(route).not.toContain('D1Database')
    expect(route).not.toContain('prepare(')
    expect(route).not.toContain('INSERT INTO')
    expect(route).not.toContain('UPDATE ')
    expect(route).toContain('validateOwnedPostMediaReferences')
    const createRoute = readFileSync(
      resolve(process.cwd(), 'src/app/api/v1/contents/route.ts'),
      'utf8',
    )
    expect(createRoute).toContain('validateOwnedPostMediaReferences')
  })

  it('returns canonical request IDs and precise invalid-query errors', () => {
    const createRoute = readFileSync(
      resolve(process.cwd(), 'src/app/api/v1/contents/route.ts'),
      'utf8',
    )
    expect(route).toContain("`req_${crypto.randomUUID()}`")
    expect(createRoute).toContain("`req_${crypto.randomUUID()}`")
    expect(createRoute).toContain("'Invalid content query'")
    expect(createRoute).not.toContain("message: 'Content service unavailable', details: {} }, requestId")
  })

  it('enforces If-Match and Idempotency-Key on content mutations', () => {
    expect(route).toContain('requireMutationHeaders')
    expect(route).toContain("request.headers.get('Idempotency-Key')?.trim() ?? ''")
    expect(route).toContain("request.headers.get('If-Match')?.trim() ?? ''")
    expect(route).toContain('idempotencyKey.length > 256')
    expect(route).toContain('ifMatch.length > 256')
    expect(route).toContain("ifMatch === '*'")
    expect(route).toContain("'PRECONDITION_REQUIRED'")
    expect(route).toContain("'PRECONDITION_FAILED'")
  })

  it('enforces Idempotency-Key on content creation', () => {
    const createRoute = readFileSync(
      resolve(process.cwd(), 'src/app/api/v1/contents/route.ts'),
      'utf8',
    )
    expect(createRoute).toContain("request.headers.get('Idempotency-Key')?.trim() ?? ''")
    expect(createRoute).toContain('idempotencyKey.length > 256')
    expect(createRoute).toContain("'PRECONDITION_REQUIRED'")
    expect(createRoute).toContain('status: 428')
  })

  it('keeps private native draft and scheduled listings authenticated and delegated to the owner-scoped W03 reader', () => {
    const createRoute = readFileSync(
      resolve(process.cwd(), 'src/app/api/v1/contents/route.ts'),
      'utf8',
    )
    expect(createRoute).toContain("['DRAFT', 'SCHEDULED'].includes(query.get('status') ?? '')")
    expect(createRoute).toContain("'UNAUTHENTICATED'")
    expect(createRoute).toContain('resolveCookieContentPrincipal')
    expect(createRoute).toContain("pathname: `/internal/content/contents${suffix}`")
    expect(createRoute).toContain('Private owner-scoped lifecycle lists are never anonymous or cacheable.')
  })

  it('keeps public GET without mutation preconditions through the shared W01 reader', () => {
    const reader = readFileSync(
      resolve(process.cwd(), 'src/content/public-content-detail-reader.ts'),
      'utf8',
    )
    expect(route).toContain('getPublicContentDetailResponse')
    expect(reader).toContain("method: 'GET'")
    expect(reader).toContain('resolveOptionalCookieContentPrincipal')
  })
})
