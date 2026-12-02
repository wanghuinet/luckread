import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { resolveRenewalAdmissionSnapshot } from '../../src/renewal-jurisdiction-admission-postgres.ts'

const requireFromW02 = createRequire(new URL('../../../W02-identity/package.json', import.meta.url))
const { Pool } = requireFromW02('pg')
const connectionString = process.env.W07_RENEWAL_ADMISSION_POSTGRES_DATABASE_URL
if (!connectionString) throw new Error('W07_RENEWAL_ADMISSION_POSTGRES_DATABASE_URL is required')

const target = new URL(connectionString)
if (!['127.0.0.1', 'localhost', 'postgres'].includes(target.hostname) ||
    target.port !== '5432' || target.pathname !== '/luckread_finance_schema') {
  throw new Error('Refusing renewal admission rehearsal outside disposable local PostgreSQL luckread_finance_schema')
}

const reportPath = process.env.W07_RENEWAL_ADMISSION_POSTGRES_REPORT ||
  'artifacts/neon/w07-renewal-admission-postgres-runtime-postflight.json'
const schema = 'w07_renewal_admission_' + randomUUID().replaceAll('-', '')
const admin = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5_000 })
let pool
let passed = false
let failure
const checks = {
  paidOriginalOrderLineResolved: false,
  buyerMarketKeptSeparateFromCreatorEstablishment: false,
  currentSellerQualificationVerified: false,
  renewalPolicyReceiptAndProviderCapabilitiesVerified: false,
  initialPolicyNotReused: false,
  revokedSellerQualificationFailsClosed: false,
  changedCreatorMarketFailsClosed: false,
  isolatedSchemaCleaned: false,
}

const now = new Date()
const nowIso = now.toISOString()
const priorIso = new Date(now.getTime() - 60_000).toISOString()
const snapshot = {
  planId: 'plan_01',
  planVersion: 1,
  creatorId: 'creator_01',
  luckreadMarketAdmission: {
    creatorId: 'creator_01',
    merchantId: 'merchant_01',
    marketCode: 'US-CA',
    admissionId: 'mma_original',
    sellerEstablishmentCountry: 'US',
    sellerTaxResidenceCountry: 'US',
    buyerMarketDeclaration: {
      marketCode: 'SG',
      evidenceType: 'BUYER_DECLARATION',
      evidenceStatus: 'DECLARED_UNVERIFIED',
      resolvedAt: nowIso,
    },
  },
}
const sourceReferences = [
  { sourceType: 'PROVIDER_CAPABILITY', capabilityType: 'TAX_CALCULATION', jurisdiction: 'SG', providerId: 'taxjar', providerReference: 'tax-sg-v2', evidenceRef: 'pcrd_tax_123456789012' },
  { sourceType: 'PROVIDER_CAPABILITY', capabilityType: 'PAYMENT_PROCESSING', jurisdiction: 'SG', providerId: 'hyperswitch', providerReference: 'psp-sg-v3', evidenceRef: 'pcrd_psp_123456789012' },
]
const verifications = { seller: 0, policy: 0, provider: [] }
const verifiers = {
  async verifySellerReview(input) {
    verifications.seller += 1
    assert.equal(input.creatorId, 'creator_01')
    assert.equal(input.marketCode, 'US-CA')
    return true
  },
  async verifyPolicyDecision(input) {
    verifications.policy += 1
    assert.equal(input.marketCode, 'SG')
    assert.equal(input.productType, 'SUBSCRIPTION')
    assert.equal(input.transactionType, 'RENEWAL')
    return true
  },
  async verifyProviderCapability(input) {
    verifications.provider.push(input.capabilityType)
    assert.equal(input.marketCode, 'SG')
    return true
  },
}

async function seed() {
  await pool.query(`
    CREATE TABLE orders (
      order_id text PRIMARY KEY, customer_id text NOT NULL, status text NOT NULL,
      confirmed_at timestamptz NOT NULL, total_minor bigint NOT NULL, currency char(3) NOT NULL
    );
    CREATE TABLE order_lines (
      order_line_id text PRIMARY KEY, order_id text NOT NULL, item_type text NOT NULL,
      item_ref text NOT NULL, item_version text NOT NULL, item_snapshot_json jsonb NOT NULL,
      quantity integer NOT NULL
    );
    CREATE TABLE payments (
      payment_id text PRIMARY KEY, order_id text NOT NULL, customer_id text NOT NULL,
      provider text NOT NULL, status text NOT NULL, amount_minor bigint NOT NULL, currency char(3) NOT NULL
    );
    CREATE TABLE merchant_market_admissions (
      admission_id text, creator_id text, merchant_id text, market_code text, state text,
      version bigint, association_version bigint, declaration_version bigint,
      seller_establishment_country text, seller_tax_residence_country text,
      review_decision_ref text, legal_policy_ref text, seller_qualification_ref text,
      effective_at timestamptz, expires_at timestamptz
    );
    CREATE TABLE merchant_profiles (merchant_id text, status text);
    CREATE TABLE creator_merchant_associations (
      creator_id text, merchant_id text, version bigint, status text,
      effective_at timestamptz, expires_at timestamptz
    );
    CREATE TABLE merchant_qualifications (
      qualification_id text, merchant_id text, capability text, jurisdiction_country text,
      jurisdiction_region text, status text, expires_at timestamptz
    );
    CREATE TABLE jurisdiction_policy_versions (
      policy_id text, market_code text, product_type text, transaction_type text,
      policy_version bigint, policy_hash text, product_seller_role text, tax_collection_role text,
      tax_calculation_provider_ref text, psp_route_policy_ref text, source_references jsonb,
      effective_from timestamptz, effective_until timestamptz
    );
    CREATE TABLE jurisdiction_policy_admission_receipts (
      policy_id text, market_code text, product_type text, transaction_type text,
      policy_version bigint, policy_hash text, tax_provider_reference text,
      psp_provider_reference text, policy_decision_id text, admitted_at timestamptz
    );
  `)
  await pool.query(
    'INSERT INTO orders VALUES ($1,$2,$3,$4::timestamptz,$5,$6)',
    ['ord_original', 'subscriber_01', 'COMPLETED', priorIso, 900, 'USD'],
  )
  await pool.query(
    'INSERT INTO order_lines VALUES ($1,$2,$3,$4,$5,$6::jsonb,1)',
    ['line_original', 'ord_original', 'MEMBERSHIP_PLAN', 'plan_01', '1', JSON.stringify(snapshot)],
  )
  await pool.query(
    'INSERT INTO payments VALUES ($1,$2,$3,$4,$5,$6,$7)',
    ['pay_original', 'ord_original', 'subscriber_01', 'hyperswitch', 'succeeded', 900, 'USD'],
  )
  await pool.query(
    'INSERT INTO merchant_profiles VALUES ($1,$2)',
    ['merchant_01', 'ACTIVE'],
  )
  await pool.query(
    'INSERT INTO creator_merchant_associations VALUES ($1,$2,3,$3,$4::timestamptz,NULL)',
    ['creator_01', 'merchant_01', 'ACTIVE', priorIso],
  )
  await pool.query(
    'INSERT INTO merchant_qualifications VALUES ($1,$2,$3,$4,$5,$6,NULL)',
    ['qual_01', 'merchant_01', 'SUBSCRIPTION', 'US', 'CA', 'APPROVED'],
  )
  await pool.query(
    'INSERT INTO merchant_market_admissions VALUES ($1,$2,$3,$4,$5,4,3,2,$6,$7,$8,$9,$10,$11::timestamptz,NULL)',
    ['mma_current', 'creator_01', 'merchant_01', 'US-CA', 'ACTIVE', 'US', 'US', 'w06:decision:seller:1', 'seller-policy-v4', 'qual_01', priorIso],
  )
  await pool.query(
    'INSERT INTO jurisdiction_policy_versions VALUES ($1,$2,$3,$4,7,$5,$6,$7,$8,$9,$10::jsonb,$11::timestamptz,NULL)',
    ['policy_sg_subscription', 'SG', 'SUBSCRIPTION', 'RENEWAL', 'a'.repeat(64), 'CREATOR', 'CREATOR_COLLECTS', 'tax-sg-v2', 'psp-sg-v3', JSON.stringify(sourceReferences), priorIso],
  )
  await pool.query(
    'INSERT INTO jurisdiction_policy_admission_receipts VALUES ($1,$2,$3,$4,7,$5,$6,$7,$8,$9::timestamptz)',
    ['policy_sg_subscription', 'SG', 'SUBSCRIPTION', 'RENEWAL', 'a'.repeat(64), 'tax-sg-v2', 'psp-sg-v3', 'jprd_policy_123456789012', priorIso],
  )
}

try {
  await admin.query('CREATE SCHEMA ' + schema)
  pool = new Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 5_000,
    options: '-c search_path=' + schema,
  })
  await seed()

  const input = {
    subscriptionId: 'sub_01',
    subscriberId: 'subscriber_01',
    creatorId: 'creator_01',
    entitlementSnapshotRef: 'commerce-order:ord_original:line:line_original',
    now: nowIso,
  }
  const result = await resolveRenewalAdmissionSnapshot(pool, input, verifiers)
  assert.equal(result.transactionType, 'RENEWAL')
  assert.equal(result.creatorMarket.marketCode, 'US')
  assert.equal(result.creatorMarket.sellerAdmissionMarketCode, 'US-CA')
  assert.equal(result.buyerMarket.marketCode, 'SG')
  assert.equal(result.policy.policyVersion, 7)
  assert.equal(result.policy.transactionType, 'RENEWAL')
  checks.paidOriginalOrderLineResolved = true
  checks.buyerMarketKeptSeparateFromCreatorEstablishment = true
  checks.currentSellerQualificationVerified = verifications.seller === 1
  checks.renewalPolicyReceiptAndProviderCapabilitiesVerified =
    verifications.policy === 1 && verifications.provider.length === 2

  await pool.query("UPDATE jurisdiction_policy_versions SET transaction_type='INITIAL'")
  await assert.rejects(
    resolveRenewalAdmissionSnapshot(pool, input, verifiers),
    /W07_RENEWAL_ADMISSION_INVALID/,
  )
  checks.initialPolicyNotReused = true
  await pool.query("UPDATE jurisdiction_policy_versions SET transaction_type='RENEWAL'")
  await pool.query("UPDATE merchant_market_admissions SET seller_establishment_country='CA'")
  await assert.rejects(
    resolveRenewalAdmissionSnapshot(pool, input, verifiers),
    /W07_RENEWAL_ADMISSION_INVALID/,
  )
  checks.changedCreatorMarketFailsClosed = true
  await pool.query("UPDATE merchant_market_admissions SET seller_establishment_country='US'")
  await pool.query("UPDATE merchant_qualifications SET status='SUSPENDED'")
  await assert.rejects(
    resolveRenewalAdmissionSnapshot(pool, input, verifiers),
    /W07_RENEWAL_ADMISSION_INVALID/,
  )
  checks.revokedSellerQualificationFailsClosed = true
  passed = Object.entries(checks).filter(([key]) => key !== 'isolatedSchemaCleaned').every(([, value]) => value === true)
} catch (error) {
  failure = error
} finally {
  try {
    await pool?.end()
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE')
    checks.isolatedSchemaCleaned = true
  } catch (cleanupError) {
    failure ??= cleanupError
  }
  const report = {
    status: passed && !failure && checks.isolatedSchemaCleaned
      ? 'W07_RENEWAL_JURISDICTION_ADMISSION_POSTGRES18_PASS'
      : 'W07_RENEWAL_JURISDICTION_ADMISSION_POSTGRES18_FAILED',
    postgresDatabase: target.pathname.slice(1),
    schema,
    ...checks,
    remoteNeonTouched: false,
    cloudflareD1Touched: false,
    productionPaymentActivation: false,
    productionCutoverAuthorized: false,
  }
  await mkdir(dirname(reportPath), { recursive: true })
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n')
  await admin.end()
}
if (failure) throw failure
if (!passed || !checks.isolatedSchemaCleaned) {
  throw new Error('W07 renewal jurisdiction admission PostgreSQL 18 rehearsal incomplete: ' + JSON.stringify(checks))
}
console.log('W07_RENEWAL_JURISDICTION_ADMISSION_POSTGRES18_PASS ' + JSON.stringify(checks))
