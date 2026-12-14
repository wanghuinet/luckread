import { describe, expect, it, vi } from 'vitest'
import { fetchPay007D20CommercialSnapshot, fetchPay007D20CommercialSnapshots } from './pay007-d20-commercial-snapshot.js'

const at = '2026-12-01T10:00:00.000Z'
const authority = {
  ip: { ipId: 'ip-1', state: 'ACTIVE', version: 4, owners: [
    { beneficiaryId: 'creator-1', state: 'ACTIVE', version: 2, effectiveFrom: '2026-01-01T00:00:00.000Z', effectiveTo: null, evidenceRef: 'owner-evidence' },
  ] },
  license: { licenseId: 'license-1', state: 'ACTIVE', version: '3', licensorId: 'creator-1', licenseeId: 'luckread',
    agreementVersion: 'agreement-1', territory: 'SG', channel: 'WEB', workType: 'ARTICLE',
    effectiveFrom: '2026-01-01T00:00:00.000Z', effectiveTo: null, evidenceRef: 'license-evidence' },
  allocationRules: [], disputeOpen: false,
}
const fetcher = (payload: unknown = authority) => {
  const calls: Request[] = []
  return {
    calls,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request
      calls.push(request.clone())
      const body = await request.json() as Record<string, unknown>
      const responsePayload = payload === authority
        ? { ...authority, license: { ...authority.license, territory: String(body.territory) } }
        : payload
      return new Response(JSON.stringify({ data: responsePayload }), { status: 200 })
    }),
  }
}

describe('PAY-007 W07 D20 commercial authority snapshot', () => {
  it('uses the existing W06 binding and checks creator, license scope and dispute state', async () => {
    const w06 = fetcher()
    const result = await fetchPay007D20CommercialSnapshot(w06, {
      ipId: 'ip-1', creatorId: 'creator-1', territory: 'SG', at, correlationId: 'corr-1',
    })
    expect(result.ip.version).toBe(4)
    expect(w06.fetch).toHaveBeenCalledOnce()
    const request = w06.calls[0]!
    expect(request.headers.get('X-LuckRead-Caller')).toBe('W07')
    const body = await request.json() as Record<string, unknown>
    expect(body).toMatchObject({ ipId: 'ip-1', territory: 'SG', channel: 'WEB', workType: 'ARTICLE', at })
  })

  it('fails closed for wrong owner, inactive license, disputes and unavailable W06', async () => {
    await expect(fetchPay007D20CommercialSnapshot(fetcher({
      ...authority, ip: { ...authority.ip, owners: [] },
    }), { ipId: 'ip-1', creatorId: 'creator-1', territory: 'SG', at, correlationId: 'corr-1' })).rejects.toThrow()
    await expect(fetchPay007D20CommercialSnapshot(fetcher({
      ...authority, license: { ...authority.license, state: 'REVOKED' },
    }), { ipId: 'ip-1', creatorId: 'creator-1', territory: 'SG', at, correlationId: 'corr-1' })).rejects.toThrow()
    await expect(fetchPay007D20CommercialSnapshot(fetcher({
      ...authority, disputeOpen: true,
    }), { ipId: 'ip-1', creatorId: 'creator-1', territory: 'SG', at, correlationId: 'corr-1' })).rejects.toThrow()
    await expect(fetchPay007D20CommercialSnapshot(undefined, {
      ipId: 'ip-1', creatorId: 'creator-1', territory: 'SG', at, correlationId: 'corr-1',
    })).rejects.toThrow()
  })

  it('resolves every declared territory independently', async () => {
    const w06 = fetcher()
    const results = await fetchPay007D20CommercialSnapshots(w06, {
      ipId: 'ip-1', creatorId: 'creator-1', territoryCodes: ['SG', 'US'], at, correlationId: 'corr-2',
    })
    expect(results.map(value => value.territory)).toEqual(['SG', 'US'])
    expect(w06.fetch).toHaveBeenCalledTimes(2)
  })
})
