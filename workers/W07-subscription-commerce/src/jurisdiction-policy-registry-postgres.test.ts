import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  consumeJurisdictionPolicyReviewApprovalPostgres,
  createJurisdictionPolicyDraftPostgres,
  JurisdictionPolicyRegistryError,
  type CreateJurisdictionPolicyDraftInput,
} from './jurisdiction-policy-registry-postgres.js'

const input: CreateJurisdictionPolicyDraftInput = {
  policyId: 'jpv_abcdefghijkl',
  marketCode: 'SG',
  productType: 'SUBSCRIPTION',
  transactionType: 'INITIAL',
  taxCollectionRole: 'REQUIRES_REVIEW',
  taxClassificationRef: 'tax-classification:pending-review',
  consumerPolicyRef: 'consumer-policy:pending-review',
  sourceReferences: [{
    sourceType: 'REGULATOR_GUIDANCE',
    jurisdiction: 'SG',
    title: 'Official regulator guidance',
    url: 'https://example.gov.sg/guidance',
    provision: 'Section 1',
    retrievedAt: '2026-12-01T00:00:00.000Z',
  },{
    sourceType:'PROVIDER_CAPABILITY',jurisdiction:'SG',title:'Tax provider capability',
    url:'https://provider.example.com/capabilities/sg',provision:'Tax calculation',retrievedAt:'2026-12-01T00:00:00.000Z',
    evidenceRef:'pcrd_tax_123456789012',capabilityType:'TAX_CALCULATION',providerId:'tax-provider',providerReference:'tax-provider:sg',
  },{
    sourceType:'PROVIDER_CAPABILITY',jurisdiction:'SG',title:'Payment provider capability',
    url:'https://provider.example.com/routes/sg',provision:'Payment processing',retrievedAt:'2026-12-01T00:00:00.000Z',
    evidenceRef:'pcrd_psp_123456789012',capabilityType:'PAYMENT_PROCESSING',providerId:'psp-provider',providerReference:'psp-route:sg',
  }],
  effectiveFrom: '2027-01-01T00:00:00.000Z',
  effectiveUntil: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  actorUserId: 'admin_01',
  requestId: 'req_123456789',
}

function poolWith(options: { latest?: number; failAudit?: boolean; existingPolicy?: { policy_version: number; policy_hash: string; status: string } } = {}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    calls.push({ sql, values })
    if (sql.includes('WHERE policy_id=$1')) return { rows: options.existingPolicy ? [options.existingPolicy] : [], rowCount: options.existingPolicy ? 1 : 0 }
    if (sql.includes('SELECT policy_version')) {
      return { rows: options.latest === undefined ? [] : [{ policy_version: options.latest }], rowCount: options.latest === undefined ? 0 : 1 }
    }
    if (options.failAudit && sql.includes('INSERT INTO audit_events')) throw new Error('audit write failed')
    return { rows: [], rowCount: 1 }
  })
  const client = { query, release: vi.fn() }
  const pool = { query, connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
  return { pool, query, calls, client }
}

describe('W07 jurisdiction policy country catalog validation',()=>{
  it('rejects user-assigned and unknown country codes before database access',async()=>{
    const f=poolWith();
    await expect(createJurisdictionPolicyDraftPostgres(f.pool,{...input,marketCode:'XK'})).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400});
    await expect(createJurisdictionPolicyDraftPostgres(f.pool,{...input,marketCode:'ZZ'})).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400});
    expect(f.pool.connect).not.toHaveBeenCalled();
  });
});

describe('W07 jurisdiction policy registry draft persistence', () => {
  it('creates the next immutable DRAFT version and audits it in the same transaction', async () => {
    const f = poolWith({ latest: 4 })
    const result = await createJurisdictionPolicyDraftPostgres(f.pool, input)

    expect(result).toEqual({
      policyId: input.policyId,
      marketCode: 'SG',
      productType: 'SUBSCRIPTION',
      transactionType: 'INITIAL',
      policyVersion: 5,
      policyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      status: 'DRAFT',
      replayed: false,
    })
    expect(f.calls.map((call) => call.sql)).toEqual(expect.arrayContaining([
      'BEGIN',
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      expect.stringContaining('INSERT INTO jurisdiction_policy_versions'),
      expect.stringContaining('INSERT INTO audit_events'),
      'COMMIT',
    ]))
    expect(f.client.release).toHaveBeenCalledOnce()
    const insert = f.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO jurisdiction_policy_versions'))
    expect(insert?.[0]).toContain('policy_hash')
    expect(insert?.[1]).toContain('REQUIRES_REVIEW')
    expect(insert?.[1]?.[5]).toMatch(/^[a-f0-9]{64}$/)
    expect(insert?.[1]?.[8]).toBe('tax-provider:sg')
    expect(insert?.[1]?.[9]).toBe('psp-route:sg')
    const storedReferences=JSON.parse(String(insert?.[1]?.[11])) as Array<Record<string,unknown>>
    expect(storedReferences.filter((source)=>source.sourceType==='PROVIDER_CAPABILITY')).toHaveLength(2)
  })

  it('hashes the complete canonical policy payload and changes the hash when policy content changes', async () => {
    const first = await createJurisdictionPolicyDraftPostgres(poolWith().pool, input)
    const replayShape = await createJurisdictionPolicyDraftPostgres(poolWith().pool, input)
    const changed = await createJurisdictionPolicyDraftPostgres(poolWith().pool, {
      ...input,
      consumerPolicyRef: 'consumer-policy:version-2',
    })
    expect(first.policyHash).toMatch(/^[a-f0-9]{64}$/)
    expect(replayShape.policyHash).toBe(first.policyHash)
    expect(changed.policyHash).not.toBe(first.policyHash)
  })

  it('replays the exact same immutable draft by policy ID without a second insert or audit', async () => {
    const firstPool = poolWith()
    const first = await createJurisdictionPolicyDraftPostgres(firstPool.pool, input)
    const retryPool = poolWith({ existingPolicy: {
      policy_version: first.policyVersion,
      policy_hash: first.policyHash,
      status: 'DRAFT',
    } })
    const replay = await createJurisdictionPolicyDraftPostgres(retryPool.pool, input)
    expect(replay).toEqual({ ...first, replayed: true })
    expect(retryPool.calls.some((call) => call.sql.includes('INSERT INTO jurisdiction_policy_versions'))).toBe(false)
    expect(retryPool.calls.some((call) => call.sql.includes('INSERT INTO audit_events'))).toBe(false)
    expect(retryPool.calls).toContainEqual({ sql: 'COMMIT', values: undefined })
  })

  it('rejects non-HTTPS provenance before opening a database connection', async () => {
    const f = poolWith()
    const invalid = { ...input, sourceReferences: [{ ...input.sourceReferences[0]!, url: 'http://example.gov.sg/rule' }] }
    await expect(createJurisdictionPolicyDraftPostgres(f.pool, invalid))
      .rejects.toBeInstanceOf(JurisdictionPolicyRegistryError)
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('requires a durable evidence reference for legal, tax and provider capability attestations', async () => {
    const f = poolWith()
    const invalid = {
      ...input,
      sourceReferences: [{
        ...input.sourceReferences[0]!,
        sourceType: 'TAX_REVIEW' as const,
        evidenceRef: undefined,
      }],
    }
    await expect(createJurisdictionPolicyDraftPostgres(f.pool, invalid))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('requires one exact-market approved tax and payment provider decision reference before database access', async () => {
    const f=poolWith()
    const invalid={...input,sourceReferences:input.sourceReferences.filter(source=>source.capabilityType!=='PAYMENT_PROCESSING')}
    await expect(createJurisdictionPolicyDraftPostgres(f.pool,invalid)).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.pool.connect).not.toHaveBeenCalled()
    const wrongMarket={...input,sourceReferences:input.sourceReferences.map(source=>source.capabilityType==='TAX_CALCULATION'?{...source,jurisdiction:'US'}:source)}
    await expect(createJurisdictionPolicyDraftPostgres(f.pool,wrongMarket)).rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('rejects control characters in policy references before database access', async () => {
    const f = poolWith()
    const invalid = { ...input, consumerPolicyRef: 'consumer-policy:\u0000injected' }
    await expect(createJurisdictionPolicyDraftPostgres(f.pool, invalid))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.pool.connect).not.toHaveBeenCalled()
  })

  it('rolls back policy creation when its audit record cannot be written', async () => {
    const f = poolWith({ failAudit: true })
    await expect(createJurisdictionPolicyDraftPostgres(f.pool, input))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 })
    expect(f.calls.map((call) => call.sql)).toContain('ROLLBACK')
    expect(f.calls.map((call) => call.sql)).not.toContain('COMMIT')
    expect(f.client.release).toHaveBeenCalledOnce()
  })
})


describe('W07 jurisdiction policy review approval consumption', () => {
  const approvedInput = {
    policyId: 'jpv_abcdefghijkl',
    policyVersion: 3,
    marketCode: 'SG',
    productType: 'SUBSCRIPTION' as const,
    transactionType: 'INITIAL' as const,
    policyHash: 'd'.repeat(64),
    decisionId: 'jprd_abcdefghijkl',
    actorUserId: 'platform-admin',
    requestId: 'req_123456789',
    correlationId: 'corr-policy-approval',
    idempotencyKey: 'consume-approval-1',
    now: '2026-12-01T00:00:00.000Z',
    providerCapabilityDecisionRefs: [
      { capabilityType:'TAX_CALCULATION',providerId:'tax-provider',providerReference:'tax-provider:sg',decisionId:'pcrd_tax_123456789012' },
      { capabilityType:'PAYMENT_PROCESSING',providerId:'psp-provider',providerReference:'psp-route:sg',decisionId:'pcrd_psp_123456789012' },
    ],
  }

  function approvalPool(options: {
    policyStatus?: string
    policyHash?: string
    previous?: { action: string; actor_json: unknown; after_json: unknown }
  } = {}) {
    const calls: Array<{ sql: string; values?: unknown[] }> = []
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM jurisdiction_policy_versions WHERE policy_id=$1 FOR SHARE')) {
        return {
          rows: [{
            policy_id: approvedInput.policyId,
            market_code: approvedInput.marketCode,
            product_type: approvedInput.productType,
            transaction_type: approvedInput.transactionType,
            policy_version: approvedInput.policyVersion,
            policy_hash: options.policyHash ?? approvedInput.policyHash,
            status: options.policyStatus ?? 'DRAFT',
            source_references: [
              {sourceType:'PROVIDER_CAPABILITY',capabilityType:'TAX_CALCULATION',jurisdiction:'SG',providerId:'tax-provider',providerReference:'tax-provider:sg',evidenceRef:'pcrd_tax_123456789012'},
              {sourceType:'PROVIDER_CAPABILITY',capabilityType:'PAYMENT_PROCESSING',jurisdiction:'SG',providerId:'psp-provider',providerReference:'psp-route:sg',evidenceRef:'pcrd_psp_123456789012'},
            ],
            tax_calculation_provider_ref:'tax-provider:sg',
            psp_route_policy_ref:'psp-route:sg',
          }],
          rowCount: 1,
        }
      }
      if (sql.includes('FROM jurisdiction_policy_admission_receipts WHERE policy_id=$1')) {
        return { rows: [{policy_hash:approvedInput.policyHash,policy_decision_id:approvedInput.decisionId,tax_provider_id:'tax-provider',tax_provider_reference:'tax-provider:sg',tax_capability_decision_id:'pcrd_tax_123456789012',psp_provider_id:'psp-provider',psp_provider_reference:'psp-route:sg',psp_capability_decision_id:'pcrd_psp_123456789012',idempotency_key:approvedInput.idempotencyKey}], rowCount:1 }
      }
      if (sql.includes('FROM audit_events WHERE event_id=$1 FOR UPDATE')) {
        return { rows: options.previous ? [options.previous] : [], rowCount: options.previous ? 1 : 0 }
      }
      return { rows: [], rowCount: 1 }
    })
    const client = { query, release: vi.fn() }
    const pool = { query, connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
    return { pool, query, calls, client }
  }

  it('persists exact W06 policy and provider approvals as an immutable admission receipt', async () => {
    const f = approvalPool()
    const result = await consumeJurisdictionPolicyReviewApprovalPostgres(f.pool, approvedInput)
    expect(result).toEqual({
      policyId: approvedInput.policyId,
      policyVersion: approvedInput.policyVersion,
      policyHash: approvedInput.policyHash,
      decisionId: approvedInput.decisionId,
      status: 'ADMISSION_READY',
      admissionReady: true,
      replayed: false,
    })
    const insert = f.calls.find((call) => call.sql.includes('INSERT INTO audit_events'))
    expect(insert).toBeDefined()
    const after = JSON.parse(String(insert?.values?.[8]))
    expect(after).toMatchObject({
      policyId: approvedInput.policyId,
      policyVersion: approvedInput.policyVersion,
      policyHash: approvedInput.policyHash,
      decisionId: approvedInput.decisionId,
      idempotencyKey: approvedInput.idempotencyKey,
      admissionReady: true,
      providerCapabilitiesVerified: true,
      providerCapabilityDecisionRefs: approvedInput.providerCapabilityDecisionRefs,
    })
    expect(f.calls.some((call) => call.sql.includes('INSERT INTO jurisdiction_policy_admission_receipts'))).toBe(true)
    expect(f.calls.some((call) => /UPDATE\s+jurisdiction_policy_versions/i.test(call.sql))).toBe(false)
    expect(f.calls.map((call) => call.sql)).toContain('COMMIT')
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('replays the same immutable approval receipt without inserting another audit event', async () => {
    const after = {
      policyId: approvedInput.policyId,
      policyVersion: approvedInput.policyVersion,
      marketCode: approvedInput.marketCode,
      productType: approvedInput.productType,
      transactionType: approvedInput.transactionType,
      policyHash: approvedInput.policyHash,
      decisionId: approvedInput.decisionId,
      idempotencyKey: approvedInput.idempotencyKey,
      status: 'ADMISSION_READY',
      admissionReady: true,
      providerCapabilitiesVerified: true,
      providerCapabilityDecisionRefs: approvedInput.providerCapabilityDecisionRefs,
    }
    const f = approvalPool({
      previous: {
        action: 'jurisdiction.policy.review_approval_consumed',
        actor_json: { actorId: approvedInput.actorUserId, actorType: 'user' },
        after_json: after,
      },
    })
    const result = await consumeJurisdictionPolicyReviewApprovalPostgres(f.pool, approvedInput)
    expect(result).toMatchObject({replayed:true,admissionReady:true,status:'ADMISSION_READY'})
    expect(f.calls.some((call) => call.sql.includes('INSERT INTO audit_events'))).toBe(false)
  })

  it('rejects a different decision for the same immutable policy version', async () => {
    const f = approvalPool({
      previous: {
        action: 'jurisdiction.policy.review_approval_consumed',
        actor_json: { actorId: approvedInput.actorUserId, actorType: 'user' },
        after_json: {
          policyHash: approvedInput.policyHash,
          policyVersion: approvedInput.policyVersion,
          decisionId: 'jprd_differentdecision',
        },
      },
    })
    await expect(consumeJurisdictionPolicyReviewApprovalPostgres(f.pool, approvedInput))
      .rejects.toMatchObject({ code: 'CONFLICT', status: 409 })
    expect(f.calls.map((call) => call.sql)).toContain('ROLLBACK')
  })

  it('does not replay another administrator’s approval receipt', async () => {
    const f = approvalPool({
      previous: {
        action: 'jurisdiction.policy.review_approval_consumed',
        actor_json: { actorId: 'another-admin', actorType: 'user' },
        after_json: {
          policyId: approvedInput.policyId,
          policyVersion: approvedInput.policyVersion,
          policyHash: approvedInput.policyHash,
          decisionId: approvedInput.decisionId,
          idempotencyKey: approvedInput.idempotencyKey,
        },
      },
    })
    await expect(consumeJurisdictionPolicyReviewApprovalPostgres(f.pool, approvedInput))
      .rejects.toMatchObject({ code: 'CONFLICT', status: 409 })
    expect(f.calls.map((call) => call.sql)).toContain('ROLLBACK')
  })

  it('rejects a different idempotency key for the same policy receipt', async () => {
    const f = approvalPool({
      previous: {
        action: 'jurisdiction.policy.review_approval_consumed',
        after_json: {
          policyId: approvedInput.policyId,
          policyVersion: approvedInput.policyVersion,
          policyHash: approvedInput.policyHash,
          decisionId: approvedInput.decisionId,
          idempotencyKey: 'different-key',
        },
      },
    })
    await expect(consumeJurisdictionPolicyReviewApprovalPostgres(f.pool, approvedInput))
      .rejects.toMatchObject({ code: 'CONFLICT', status: 409 })
    expect(f.calls.map((call) => call.sql)).toContain('ROLLBACK')
  })

  it('refuses to consume an approval against a non-draft or different policy hash', async () => {
    const wrongStatus = approvalPool({ policyStatus: 'APPROVED' })
    await expect(consumeJurisdictionPolicyReviewApprovalPostgres(wrongStatus.pool, approvedInput))
      .rejects.toMatchObject({ code: 'CONFLICT', status: 409 })
    const wrongHash = approvalPool({ policyHash: 'e'.repeat(64) })
    await expect(consumeJurisdictionPolicyReviewApprovalPostgres(wrongHash.pool, approvedInput))
      .rejects.toMatchObject({ code: 'CONFLICT', status: 409 })
  })
})

