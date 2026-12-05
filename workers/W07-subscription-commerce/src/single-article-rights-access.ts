import { transitionEntitlementGrant } from './entitlement-grant-postgres.js'
import { SubscriptionRuntimeError } from './subscription-runtime.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'

type W06RightsVerifier = Readonly<{
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}>
type GrantRow = Record<string, unknown> & {
  grant_id: string; source_id: string; version: number; status: string; owner_id: string; source_type: string
}
type ArticlePurchaseSnapshot = Readonly<{
  offerId: string; offerVersion: number; contentId: string; contentVersion: string;
  creatorId: string; sellerRole: 'CREATOR'; sellerId: string;
  sourceType: 'SINGLE_CONTENT_PURCHASE'; entitlementKey: 'content.purchase';
  rightsDecisionId: string; rightsDecisionVersion: number; territoryCodes: string[];
  luckreadMarketAdmission: Readonly<{
    marketCode: string;
    productType: 'PAID_ARTICLE';
    buyerMarketDeclaration: Readonly<{
      marketCode: string; evidenceType: 'BUYER_DECLARATION';
      evidenceStatus: 'DECLARED_UNVERIFIED'; resolvedAt: string;
    }>;
  }>;
}>

const bounded = (value: unknown, max = 256): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)

function parsePurchaseSnapshot(raw: unknown, contentId: string, creatorId: string): ArticlePurchaseSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const admission = value.luckreadMarketAdmission;
  const marketAdmission = admission && typeof admission === 'object' && !Array.isArray(admission)
    ? admission as Record<string, unknown> : null;
  const declaration = marketAdmission?.buyerMarketDeclaration && typeof marketAdmission.buyerMarketDeclaration === 'object' && !Array.isArray(marketAdmission.buyerMarketDeclaration)
    ? marketAdmission.buyerMarketDeclaration as Record<string, unknown> : null;
  const buyerMarketCode = marketAdmission?.marketCode;
  const productType = marketAdmission?.productType;
  if (!bounded(value.offerId) || !/^aof_[a-f0-9]{64}$/.test(value.offerId) ||
      !Number.isSafeInteger(value.offerVersion) || Number(value.offerVersion) < 1 ||
      value.contentId !== contentId || !bounded(value.contentVersion) ||
      value.creatorId !== creatorId || value.sellerRole !== 'CREATOR' ||
      value.sellerId !== creatorId || value.sourceType !== 'SINGLE_CONTENT_PURCHASE' ||
      value.entitlementKey !== 'content.purchase' || !bounded(value.rightsDecisionId) ||
      !Number.isSafeInteger(value.rightsDecisionVersion) || Number(value.rightsDecisionVersion) < 1 ||
      !Number.isSafeInteger(Number(value.contentVersion)) || Number(value.contentVersion) < 1 ||
      !Array.isArray(value.territoryCodes) || value.territoryCodes.length < 1 ||
      value.territoryCodes.length > 50 ||
      !value.territoryCodes.every(code => typeof code === 'string' && (code === 'WORLDWIDE' || isCatalogMarketCode(code))) ||
      new Set(value.territoryCodes).size !== value.territoryCodes.length ||
      typeof buyerMarketCode !== 'string' || !isCatalogMarketCode(buyerMarketCode) || productType !== 'PAID_ARTICLE' ||
      !declaration || declaration.marketCode !== buyerMarketCode ||
      declaration.evidenceType !== 'BUYER_DECLARATION' || declaration.evidenceStatus !== 'DECLARED_UNVERIFIED' ||
      typeof declaration.resolvedAt !== 'string' || !Number.isFinite(Date.parse(declaration.resolvedAt)) ||
      (!value.territoryCodes.includes(buyerMarketCode) && !value.territoryCodes.includes(buyerMarketCode.split('-')[0]) && !value.territoryCodes.includes('WORLDWIDE'))) return null
  return value as unknown as ArticlePurchaseSnapshot
}

async function idempotencyKey(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return 'rights-revoke-' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * W03's content.purchase access decision is rechecked against W06's current
 * rights authority. A revoked/expired decision lazily revokes the exact source
 * grant in W07; no W06/W03 database is read and no new Queue or binding exists.
 */
export async function enforceCurrentSingleArticleRightsForAccess(input: Readonly<{
  membershipPool: W07WebhookPostgresPool
  financePool: W07WebhookPostgresPool
  w06: W06RightsVerifier | undefined
  beneficiaryId: string
  contentId: string
  creatorId: string
  buyerMarketCode: string
  correlationId: string
  requestId: string
  now: string
}>): Promise<boolean> {
  if (!bounded(input.beneficiaryId) || !bounded(input.contentId) ||
      !bounded(input.creatorId) || !bounded(input.correlationId) || !bounded(input.requestId) ||
      !Number.isFinite(Date.parse(input.now))) {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  let grants: { rows: GrantRow[] }
  try {
    grants = await input.membershipPool.query<GrantRow>(
      'SELECT grant_id, source_id, version, status, owner_id, source_type ' +
      'FROM membership_entitlement_grants WHERE subject_id=$1 AND beneficiary_id=$1 AND owner_type=\'CREATOR\' ' +
      'AND owner_id=$2 AND entitlement_key=\'content.purchase\' AND resource_scope_type=\'CONTENT\' ' +
      'AND resource_scope_id=$3 AND status=\'ACTIVE\' AND effective_at <= $4 ' +
      'AND (expires_at IS NULL OR expires_at > $4) ORDER BY created_at DESC LIMIT 101',
      [input.beneficiaryId, input.creatorId, input.contentId, input.now],
    )
  } catch {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  if (grants.rows.length > 100) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  if (grants.rows.length === 0) return false

  let validGrantFound = false
  for (const grant of grants.rows) {
    if (grant.source_type !== 'SINGLE_CONTENT_PURCHASE') {
      // A separate active entitlement (e.g. a complimentary grant) remains authoritative.
      return true
    }
    const source = /^commerce-order:(ord_[A-Za-z0-9_-]{1,128}):line:([A-Za-z0-9_-]{1,255})$/.exec(grant.source_id)
    if (!source || !bounded(grant.grant_id) || !Number.isSafeInteger(grant.version) ||
        grant.version < 1 || grant.status !== 'ACTIVE' || grant.owner_id !== input.creatorId) {
      continue
    }
    let lineResult: { rows: Array<Record<string, unknown>> }
    try {
      lineResult = await input.financePool.query(
        'SELECT item_snapshot_json FROM order_lines WHERE order_id=$1 AND order_line_id=$2 ' +
        'AND item_type=\'SINGLE_ARTICLE\' LIMIT 2',
        [source[1], source[2]],
      )
    } catch {
      throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
    }
    if (lineResult.rows.length !== 1 || typeof lineResult.rows[0]?.item_snapshot_json !== 'string') continue
    let rawSnapshot: unknown
    try { rawSnapshot = JSON.parse(lineResult.rows[0].item_snapshot_json as string) as unknown }
    catch { continue }
    const snapshot = parsePurchaseSnapshot(rawSnapshot, input.contentId, input.creatorId)
    if (!snapshot) continue

    if (!input.w06 || !isCatalogMarketCode(input.buyerMarketCode)) {
      throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
    }
    const buyerTerritoryCovered = snapshot.territoryCodes.includes(input.buyerMarketCode) ||
      snapshot.territoryCodes.includes(input.buyerMarketCode.split('-')[0]) ||
      snapshot.territoryCodes.includes('WORLDWIDE')
    if (!buyerTerritoryCovered) continue
    const territoryCode = input.buyerMarketCode
    let response: Response
    try {
      response = await input.w06.fetch(new Request(
        'https://luckread-w06.internal/internal/rights-commercial-licenses/verify',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-LuckRead-Caller': 'W07',
            'X-LuckRead-Transport-Version': '1.0',
            'X-LuckRead-Principal-User-Id': 'W07',
            'X-LuckRead-Correlation-Id': input.correlationId,
            'X-LuckRead-Request-Id': input.requestId,
          },
          body: JSON.stringify({
            workRef: snapshot.contentId,
            contentVersion: Number(snapshot.contentVersion),
            licensorRef: snapshot.creatorId,
            territoryCode,
          }),
        },
      ))
    } catch {
      throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
    }
    if (!response.ok) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
    const envelope: unknown = await response.json().catch(() => null)
    const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
      ? (envelope as Record<string, unknown>).data : null
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        typeof (data as Record<string, unknown>).verified !== 'boolean') {
      throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
    }
    const decision = data as Record<string, unknown>
    const current = decision.verified === true &&
      decision.decisionId === snapshot.rightsDecisionId &&
      decision.requestVersion === snapshot.rightsDecisionVersion &&
      decision.workRef === snapshot.contentId &&
      decision.contentVersion === Number(snapshot.contentVersion) &&
      decision.licensorRef === snapshot.creatorId &&
      decision.useCase === 'SINGLE_ARTICLE_SALE' &&
      decision.territoryCode === territoryCode
    if (current) {
      validGrantFound = true
      continue
    }
    await transitionEntitlementGrant(input.membershipPool, {
      grantId: grant.grant_id,
      expectedVersion: grant.version,
      status: 'REVOKED',
      reason: 'W06_RIGHTS_DECISION_NO_LONGER_CURRENT:' + snapshot.rightsDecisionId + ':' + snapshot.rightsDecisionVersion,
      actorId: null,
      idempotencyKey: await idempotencyKey(grant.grant_id + '\u0000' + snapshot.rightsDecisionId + '\u0000' + snapshot.rightsDecisionVersion),
      correlationId: input.correlationId,
      now: input.now,
    })
  }
  return validGrantFound
}
