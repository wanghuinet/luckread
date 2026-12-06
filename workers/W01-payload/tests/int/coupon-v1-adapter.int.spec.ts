import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const createRoute = readFileSync(resolve(process.cwd(), 'src/app/api/v1/commerce/coupons/route.ts'), 'utf8')
const lifecycleRoute = readFileSync(resolve(process.cwd(), 'src/app/api/v1/commerce/coupons/[couponId]/route.ts'), 'utf8')
const w06Client = readFileSync(resolve(process.cwd(), 'src/moderation/w06-moderation-client.ts'), 'utf8')
const w06Worker = readFileSync(resolve(process.cwd(), '../W06-governance/src/index.ts'), 'utf8')
const w07Worker = readFileSync(resolve(process.cwd(), '../W07-subscription-commerce/src/index.ts'), 'utf8')
const w07Http = readFileSync(resolve(process.cwd(), '../W07-subscription-commerce/src/coupon-http-runtime.ts'), 'utf8')
const w07Management = readFileSync(resolve(process.cwd(), '../W07-subscription-commerce/src/coupon-management-postgres.ts'), 'utf8')
const w07Reservations = readFileSync(resolve(process.cwd(), '../W07-subscription-commerce/src/coupon-reservations-postgres.ts'), 'utf8')
const w07Schema = readFileSync(resolve(process.cwd(), '../W07-subscription-commerce/src/neon-postgres-migrations/0010_w07_coupons.sql'), 'utf8')
const w08Casl = readFileSync(resolve(process.cwd(), '../W08-creator/src/authz/casl-policy.ts'), 'utf8')
const permissions = JSON.parse(readFileSync(resolve(process.cwd(), '../../contracts/authz/permissions.json'), 'utf8'))

describe('Phase 5B coupon API and cross-worker contract', () => {
  it('requires W08 creator CASL and active creator identity before coupon creation', () => {
    expect(createRoute).toContain("'coupon.create.own'")
    expect(createRoute).toContain("'/internal/authz/check-permission'")
    expect(createRoute).toContain("'/internal/creator/self'")
    expect(createRoute).toContain('verifiedCreatorId: creatorId')
    expect(createRoute).not.toContain('body.issuerId')
    expect(createRoute).not.toContain('body.creatorId')
  })

  it('lists only authenticated creator-owned coupons and never re-discloses one-time codes', () => {
    expect(createRoute).toContain("export async function GET(request: Request)")
    expect(createRoute).toContain("'coupon.read.own'")
    expect(createRoute).toContain("pathname: '/commerce/coupons?limit=50'")
    expect(createRoute).toContain("coupon.code !== null")
    expect(w07Http).toContain("request.method === 'GET'")
    expect(w07Http).toContain('listOwnCouponDefinitions(pool, creatorId, limit)')
    expect(w07Management).toContain("d.issuer_type=\\'CREATOR\\' AND d.issuer_id=$1")
    expect(w07Management).toContain('codeAvailableOnce: code !== null')
  })

  it('writes W06 intent audit before invoking W07 and never sends the raw code to W06', () => {
    expect(createRoute).toContain('callW06CouponOperationAudit')
    expect(createRoute.indexOf('callW06CouponOperationAudit')).toBeLessThan(
      createRoute.indexOf('const w07Response = await callW07Subscription'),
    )
    expect(createRoute).toContain("const eventId = 'evt_coupon_created_' + couponId")
    expect(createRoute).toContain("eventId,\n          targetType: 'Coupon'")
    expect(createRoute).toContain("action?: unknown }).action !== 'coupon.definition.create_requested'")
    expect(createRoute).not.toContain('couponCode:')
    expect(w06Client).toContain("'/internal/audit-events/coupon-operation'")
    expect(w06Worker).toContain("url.pathname === '/internal/audit-events/coupon-operation'")
    expect(w06Worker).toContain('persistIdempotentCouponOperationAudit(env, event)')
    expect(w06Worker).toContain('coupon.definition.create_requested')
    expect(w06Worker).toContain('AUDIT_EVENT_CONFLICT')
  })

  it('exposes owner-scoped revision and lifecycle actions with idempotency and version CAS', () => {
    for (const action of [
      'coupon.read.own', 'coupon.update.own', 'coupon.publish.own',
      'coupon.suspend.own', 'coupon.revoke.own',
    ]) expect(lifecycleRoute).toContain(action)
    expect(lifecycleRoute).toContain("request.headers.get('Idempotency-Key')")
    expect(lifecycleRoute).toContain("request.headers.get('If-Match')")
    expect(lifecycleRoute).toContain("coupon-definition-v")
    expect(lifecycleRoute).toContain("errorResponse(428, 'PRECONDITION_REQUIRED'")
    expect(lifecycleRoute).toContain("errorResponse(412, 'PRECONDITION_FAILED'")
    expect(lifecycleRoute).toContain('expectedVersionNumber + 1 === current.definitionVersion')
    expect(lifecycleRoute).toContain("headers: { 'cache-control': 'no-store', ETag: etag }")
    expect(lifecycleRoute).toContain('callW06CouponOperationAudit')
    expect(lifecycleRoute.indexOf('callW06CouponOperationAudit')).toBeLessThan(
      lifecycleRoute.indexOf('const w07Response = await callW07Subscription'),
    )
  })

  it('keeps W07 coupon management private to W01 and binds writes to verified creator identity', () => {
    expect(w07Http).toContain("request.headers.get('X-LuckRead-Caller') !== 'W01'")
    expect(w07Http).toContain("X-LuckRead-Verified-Creator-Id")
    expect(w07Http).toContain("!/^L[3-8]$/.test(layer)")
    expect(w07Worker).toContain('handleCouponManagementRequest(request, principal, runtimeEnv)')
  })

  it('stores one-way coupon digests, immutable versions and W06-linked append-only operation receipts', () => {
    expect(w07Schema).toContain('code_digest TEXT NOT NULL UNIQUE')
    expect(w07Schema).toContain('coupon_versions_immutable_update')
    expect(w07Schema).toContain('coupon_definitions_update_guard')
    expect(w07Schema).toContain('coupon_reservations_update_guard')
    expect(w07Schema).toContain('w06_audit_event_id TEXT NOT NULL UNIQUE')
    expect(w07Schema).toContain('coupon_operation_receipts_immutable_update')
    expect(w07Schema).not.toMatch(/coupon_code\s+TEXT/i)
    expect(w07Management).toContain('generateCouponCode()')
    expect(w07Management).toContain('digestCouponCode(couponCode)')
    expect(w07Management).toContain('codeAvailableOnce: code !== null')
    expect(w07Reservations).toContain('FOR UPDATE OF d')
    expect(w07Reservations).toContain('pg_advisory_xact_lock')
    expect(w07Reservations).toContain('releaseCouponReservationAfterFinanceTerminal')
  })

  it('registers buyer, creator and platform coupon permissions in the canonical CASL catalogue', () => {
    for (const name of [
      'coupon.apply', 'coupon.create.own', 'coupon.read.own', 'coupon.update.own',
      'coupon.publish.own', 'coupon.suspend.own', 'coupon.revoke.own', 'coupon.manage.any',
    ]) {
      expect(permissions['x-permissions'].some((entry: { name: string }) => entry.name === name)).toBe(true)
    }
    expect(w08Casl).toContain("grant('coupon.apply', 'Coupon')")
    expect(w08Casl).toContain("grant('coupon.create.own', 'Coupon', selfOwnerCondition(subjectId))")
    expect(w08Casl).toContain("grant('coupon.manage.any', 'Coupon')")
  })
})
