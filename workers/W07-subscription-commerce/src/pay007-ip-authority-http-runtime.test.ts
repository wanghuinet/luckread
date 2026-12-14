import { describe, expect, it, vi } from 'vitest'
import { handlePay007IpAuthorityRequest } from './pay007-ip-authority-http-runtime.js'

const snapshot = {
  ip: {
    ipId: 'ip-1', state: 'ACTIVE', version: 3,
    owners: [{ beneficiaryId: 'creator-1', state: 'ACTIVE', version: 2, effectiveFrom: '2026-01-01T00:00:00.000Z', effectiveTo: null, evidenceRef: 'evidence:owner' }],
  },
  license: {
    licenseId: 'license-1', state: 'ACTIVE', version: '4', licensorId: 'creator-1',
    licenseeId: 'platform', agreementVersion: 'agreement-4', territory: 'SG',
    channel: 'WEB', workType: 'ARTICLE', effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: null, evidenceRef: 'evidence:license',
  },
  allocationRules: [{ ruleId: 'rule-1', ruleVersion: 1, agreementVersion: 'agreement-4', beneficiaryId: 'creator-1', kind: 'ROYALTY', basis: 'NET', shareBps: 10000, effectiveFrom: '2026-01-01T00:00:00.000Z', effectiveTo: null, evidenceRef: 'evidence:rule' }],
  disputeOpen: false,
}
const makeDeps = (data: unknown = snapshot) => ({
  w06: { fetch: vi.fn(async () => Response.json({ data })) },
  assertW03Transport: vi.fn(),
  applyRateLimit: vi.fn(async () => undefined),
  getVerifiedCreatorId: vi.fn(() => 'creator-1'),
})
const makeRequest = (body: unknown = {
  ipId: 'ip-1', territory: 'SG', channel: 'WEB', workType: 'ARTICLE', at: '2026-12-13T00:00:00.000Z',
}) => new Request('https://w07.internal/internal/pay007/ip-authority/verify', {
  method: 'POST', headers: { 'content-type': 'application/json', 'X-LuckRead-Correlation-Id': 'corr-1' },
  body: JSON.stringify(body),
})

describe('PAY-007 W07 D20 authority bridge', () => {
  it('returns versioned D20 authority only when creator ownership and active license match', async () => {
    const deps = makeDeps()
    const response = await handlePay007IpAuthorityRequest(makeRequest(), deps)
    const body = await response!.json() as any
    expect(response?.status).toBe(200)
    expect(body.data).toMatchObject({ verified: true, creatorId: 'creator-1', snapshot: { ip: { version: 3 }, disputeOpen: false } })
    expect(deps.w06.fetch).toHaveBeenCalledOnce()
    expect(deps.applyRateLimit).toHaveBeenCalledOnce()
    const forwarded = (deps.w06.fetch as any).mock.calls[0][0] as Request
    expect(forwarded.headers.get('X-LuckRead-Caller')).toBe('W07')
    expect(forwarded.url).toContain('/internal/ip-rights/authority-snapshot')
  })

  it('fails closed when creator is not the active beneficiary', async () => {
    const deps = makeDeps({ ...snapshot, ip: { ...snapshot.ip, owners: [] } })
    const response = await handlePay007IpAuthorityRequest(makeRequest(), deps)
    expect(response?.status).toBe(409)
  })

  it('supports ownership-only association without treating a missing commercial license as valid for sale', async () => {
    const deps = makeDeps({ ...snapshot, license: null })
    const response = await handlePay007IpAuthorityRequest(makeRequest({
      ipId: 'ip-1', territory: 'WORLDWIDE', channel: 'WEB', workType: 'ARTICLE',
      at: '2026-12-13T00:00:00.000Z', purpose: 'OWNERSHIP_ASSOCIATION',
    }), deps)
    const body = await response!.json() as any
    expect(response?.status).toBe(200)
    expect(body.data).toMatchObject({ verified: true, purpose: 'OWNERSHIP_ASSOCIATION', snapshot: { license: null } })
  })

  it('fails closed for inactive license or open dispute', async () => {
    const inactive = makeDeps({ ...snapshot, license: { ...snapshot.license, state: 'REVOKED' } })
    expect((await handlePay007IpAuthorityRequest(makeRequest(), inactive))?.status).toBe(409)
    const disputed = makeDeps({ ...snapshot, disputeOpen: true })
    expect((await handlePay007IpAuthorityRequest(makeRequest(), disputed))?.status).toBe(409)
  })

  it('rejects malformed input and does not call W06', async () => {
    const deps = makeDeps()
    const response = await handlePay007IpAuthorityRequest(makeRequest({ ipId: 'ip-1', territory: 'sg', channel: 'WEB', workType: 'ARTICLE', at: '2026-12-13T00:00:00Z' }), deps)
    expect(response?.status).toBe(400)
    expect(deps.w06.fetch).not.toHaveBeenCalled()
  })

  it('rejects callers that fail W03 service transport validation', async () => {
    const deps = makeDeps()
    deps.assertW03Transport.mockImplementation(() => { throw Object.assign(new Error('denied'), { status: 403 }) })
    const response = await handlePay007IpAuthorityRequest(makeRequest(), deps)
    expect(response?.status).toBe(403)
    expect(deps.w06.fetch).not.toHaveBeenCalled()
  })

  it('returns unavailable when W06 binding is absent', async () => {
    const deps = { ...makeDeps(), w06: undefined }
    expect((await handlePay007IpAuthorityRequest(makeRequest(), deps))?.status).toBe(503)
  })
})
