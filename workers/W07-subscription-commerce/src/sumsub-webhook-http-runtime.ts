/// <reference types="@cloudflare/workers-types" />

import { readBoundedProviderWebhookBody } from './provider-webhook-body.js'
import { sha256BytesToHex } from '../../W10-async/src/canonical-json-idempotency.js'
import { getW07BuyerJurisdictionWebhookPool } from './neon/payment-method-read-runtime.js'
import { recordBuyerJurisdictionWebhookPostgres } from './buyer-jurisdiction-evidence-postgres.js'
import { verifySumsubWebhookDigest } from './sumsub-webhook-signature.js'

type Env = Readonly<{
  W07_DATABASE_DRIVER?: string
  HYPERDRIVE_FINANCE_DB?: { connectionString?: string }
  SUMSUB_WEBHOOK_SECRET?: string
}>

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() },
    { status, headers: { 'cache-control': 'no-store' } })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseSumsubEvent(rawBody: ArrayBuffer): {
  eventRef: string
  createdAt: string
  sandboxMode: boolean
} | null {
  let value: unknown
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody)) as unknown } catch { return null }
  if (!isRecord(value) || value.type !== 'applicantReviewed' ||
      !isRecord(value.reviewResult) ||
      !['GREEN', 'RED'].includes(String(value.reviewResult.reviewAnswer)) ||
      typeof value.applicantId !== 'string' || value.applicantId.length < 1 || value.applicantId.length > 255 ||
      typeof value.externalUserId !== 'string' || value.externalUserId.length < 1 || value.externalUserId.length > 256 ||
      typeof value.createdAtMs !== 'string' || value.createdAtMs.length > 64) return null

  const created = new Date(value.createdAtMs)
  if (!Number.isFinite(created.getTime())) return null
  const eventRef = typeof value.correlationId === 'string' && value.correlationId.length > 0 && value.correlationId.length <= 255
    ? value.correlationId
    : typeof value.inspectionId === 'string' && value.inspectionId.length > 0 && value.inspectionId.length <= 255
      ? value.inspectionId + ':' + value.type + ':' + created.toISOString()
      : null
  if (!eventRef || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$/.test(eventRef)) return null

  // Unknown/missing environment metadata is never treated as production evidence.
  const sandboxMode = value.sandboxMode !== false || value.testMode === true
  return { eventRef, createdAt: created.toISOString(), sandboxMode }
}

/** W01-only relay. This receiver stores signed event evidence only; it never grants market eligibility. */
export async function handleSumsubBuyerJurisdictionWebhookRequest(
  request: Request,
  env: Env,
): Promise<Response | null> {
  let url: URL
  try { url = new URL(request.url) } catch { return errorResponse(400, 'WEBHOOK_REJECTED', 'Webhook URL is invalid') }
  if (url.pathname !== '/internal/webhooks/sumsub/buyer-jurisdiction') return null
  if (request.method !== 'POST') return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
  if (request.headers.get('X-LuckRead-Caller') !== 'W01' ||
      request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
      !request.headers.get('X-LuckRead-Correlation-Id')?.trim()) {
    return errorResponse(403, 'PERMISSION_DENIED', 'Webhook transport is not authorized')
  }
  if (env.W07_DATABASE_DRIVER?.trim().toLowerCase() !== 'neon' ||
      typeof env.SUMSUB_WEBHOOK_SECRET !== 'string' ||
      env.SUMSUB_WEBHOOK_SECRET.length < 1 || env.SUMSUB_WEBHOOK_SECRET.length > 4096) {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Sumsub webhook is not configured')
  }
  const rawBody = await readBoundedProviderWebhookBody(request, errorResponse)
  if (rawBody instanceof Response) return rawBody

  const valid = await verifySumsubWebhookDigest(
    rawBody,
    request.headers.get('X-Payload-Digest'),
    request.headers.get('X-Payload-Digest-Alg'),
    env.SUMSUB_WEBHOOK_SECRET,
  )
  if (!valid) return errorResponse(401, 'INVALID_SIGNATURE', 'Sumsub webhook digest is invalid')

  const event = parseSumsubEvent(rawBody)
  if (!event) return errorResponse(400, 'WEBHOOK_REJECTED', 'Sumsub event is not supported')
  try {
    const pool = getW07BuyerJurisdictionWebhookPool(env)
    const payloadSha256 = await sha256BytesToHex(new Uint8Array(rawBody))
    const result = await recordBuyerJurisdictionWebhookPostgres(pool, {
      inboxId: 'bwh_' + crypto.randomUUID(),
      provider: 'SUMSUB',
      providerEventRef: event.eventRef,
      providerEventCreatedAt: event.createdAt,
      payloadSha256,
      signatureVerified: true,
      sandboxMode: event.sandboxMode,
    })
    return Response.json({
      data: { outcome: result.outcome, eventReceiptStored: true, evidencePromoted: false },
      requestId: 'req_' + crypto.randomUUID(),
    }, { status: 200, headers: { 'cache-control': 'no-store' } })
  } catch {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Sumsub event receipt could not be persisted')
  }
}
