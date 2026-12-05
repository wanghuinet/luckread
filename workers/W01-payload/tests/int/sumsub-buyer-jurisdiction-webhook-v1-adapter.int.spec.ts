import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const route = readFileSync(resolve(process.cwd(), 'src/app/api/v1/webhooks/sumsub/buyer-jurisdiction/route.ts'), 'utf8')
const verificationRoute = readFileSync(resolve(process.cwd(), 'src/app/api/v1/buyer/jurisdiction/verification-session/route.ts'), 'utf8')
const client = readFileSync(resolve(process.cwd(), 'src/subscription/w07-subscription-client.ts'), 'utf8')
const bodyReader = readFileSync(resolve(process.cwd(), 'src/subscription/provider-webhook-body.ts'), 'utf8')
const runtime = readFileSync(resolve(process.cwd(), '../../workers/W07-subscription-commerce/src/sumsub-webhook-http-runtime.ts'), 'utf8')
const signature = readFileSync(resolve(process.cwd(), '../../workers/W07-subscription-commerce/src/sumsub-webhook-signature.ts'), 'utf8')
const persistence = readFileSync(resolve(process.cwd(), '../../workers/W07-subscription-commerce/src/buyer-jurisdiction-evidence-postgres.ts'), 'utf8')
const migration = readFileSync(resolve(process.cwd(), '../../workers/W07-subscription-commerce/src/neon-postgres-migrations-d1-04/0008_w07_d1_04_buyer_jurisdiction_evidence.sql'), 'utf8')

describe('Sumsub buyer jurisdiction webhook adapter', () => {
  it('binds buyer verification-session creation to the W02 cookie principal', () => {
    expect(verificationRoute).toContain('resolveCookieSubscriptionPrincipal(request)')
    expect(verificationRoute).toContain('createBuyerJurisdictionVerificationSession({ request, principal })')
    expect(verificationRoute).not.toContain('request.json()')
    expect(client).toContain('/internal/buyer-jurisdiction/verification-session')
    expect(client).toContain("headers.set('X-LuckRead-Principal-User-Id', input.principal.userId)")
  })

  it('bounds raw bytes at W01 and never parses or reserializes the provider payload', () => {
    expect(route).toContain('readBoundedProviderWebhookBody(request, errorResponse)')
    expect(route).toContain('forwardW07SumsubBuyerJurisdictionWebhook({ request, rawBody })')
    expect(route).not.toContain('request.json()')
    expect(route).not.toContain('JSON.stringify')
    expect(bodyReader).toContain('request.body.getReader()')
  })

  it('forwards only Sumsub digest headers and fixed W01 transport metadata', () => {
    expect(client).toContain('/internal/webhooks/sumsub/buyer-jurisdiction')
    expect(client).toContain("'X-Payload-Digest'")
    expect(client).toContain("'X-Payload-Digest-Alg'")
    expect(client).toContain("'X-LuckRead-Caller': 'W01'")
    expect(client).not.toContain('input.request.headers.forEach')
  })

  it('verifies raw bytes before parsing and persists only signed event receipts', () => {
    expect(runtime).toContain('verifySumsubWebhookDigest(')
    expect(runtime.indexOf('verifySumsubWebhookDigest(')).toBeLessThan(runtime.indexOf('parseSumsubEvent(rawBody)'))
    expect(runtime).toContain('signatureVerified: true')
    expect(runtime).toContain('evidencePromoted: false')
    expect(runtime).toContain('sandboxMode = value.sandboxMode !== false')
    expect(signature).toContain('crypto.subtle.importKey')
    expect(signature).toContain('HMAC_SHA256_HEX')
    expect(persistence).toContain('signature_verified=TRUE')
    expect(persistence).toContain('i.sandbox_mode=FALSE')
  })

  it('keeps raw evidence receipt separate from verified market evidence', () => {
    expect(migration).toContain('buyer_jurisdiction_webhook_inbox')
    expect(migration).toContain('buyer_jurisdiction_evidence')
    expect(migration).toContain('signature_verified BOOLEAN NOT NULL CHECK (signature_verified = TRUE)')
    expect(runtime).not.toContain('persistVerifiedBuyerJurisdictionEvidencePostgres(')
    expect(runtime).not.toContain('VERIFIED_DOCUMENT')
  })
})
