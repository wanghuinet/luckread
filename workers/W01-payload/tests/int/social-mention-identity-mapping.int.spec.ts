import { beforeEach, describe, expect, it, vi } from 'vitest'

const { callW02 } = vi.hoisted(() => ({ callW02: vi.fn() }))

vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }))
vi.mock('payload', () => ({ getPayload: vi.fn() }))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('../../src/auth/w02-session-client.js', () => ({ callW02 }))

import { resolveSocialMentionTargets } from '../../src/social/w05-social-client.js'

describe('social mention identity mapping', () => {
  beforeEach(() => {
    callW02.mockReset()
    callW02.mockResolvedValue(new Response(JSON.stringify({
      data: [{ userId: 'w02-identity-alice', handle: 'alice01' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
  })

  it('resolves mention targets from W02 canonical identities, not Payload user rows', async () => {
    await expect(resolveSocialMentionTargets('Hello @alice01 and @legacyprofile'))
      .resolves.toEqual([{ userId: 'w02-identity-alice', handle: 'alice01' }])

    expect(callW02).toHaveBeenCalledWith('/internal/identity/mentions/resolve', expect.objectContaining({
      method: 'POST',
      body: { handles: ['alice01', 'legacyprofile'] },
    }))
  })

  it('does not call W02 for content without mentions', async () => {
    await expect(resolveSocialMentionTargets('plain text only')).resolves.toEqual([])
    expect(callW02).not.toHaveBeenCalled()
  })

  it('fails closed when the canonical identity resolver is unavailable', async () => {
    callW02.mockResolvedValueOnce(new Response(JSON.stringify({
      error: { code: 'SERVICE_UNAVAILABLE' },
    }), { status: 503 }))
    await expect(resolveSocialMentionTargets('hello @alice01'))
      .rejects.toMatchObject({ status: 503, code: 'IDENTITY_LOOKUP_UNAVAILABLE' })
  })
})
