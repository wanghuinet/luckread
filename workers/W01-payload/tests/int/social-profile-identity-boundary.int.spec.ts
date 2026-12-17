import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetPayload, mockCallW02 } = vi.hoisted(() => ({
  mockGetPayload: vi.fn(),
  mockCallW02: vi.fn(),
}))

vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: vi.fn() }))
vi.mock('payload', () => ({ getPayload: mockGetPayload }))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('../../src/auth/w02-session-client.js', () => ({ callW02: mockCallW02 }))

import { resolveSocialProfileIdentity, resolveSocialProfileIdentityId } from '../../src/social/w05-social-client.js'

describe('W01 social profile identity boundary', () => {
  beforeEach(() => {
    mockGetPayload.mockReset()
    mockCallW02.mockReset()
  })

  it('maps a legacy numeric Payload row ID to its canonical W02 identity ID', async () => {
    const findByID = vi.fn().mockResolvedValue({ id: 27, identityId: 'w02-user-27' })
    const find = vi.fn()
    mockGetPayload.mockResolvedValue({ findByID, find })

    await expect(resolveSocialProfileIdentity('27')).resolves.toEqual({
      identityId: 'w02-user-27', payloadProfileId: '27',
    })
    expect(findByID).toHaveBeenCalledWith({
      collection: 'users', id: '27', depth: 0, overrideAccess: true,
    })
    expect(find).not.toHaveBeenCalled()
    expect(mockCallW02).not.toHaveBeenCalled()
  })

  it('validates canonical opaque identity IDs through W02 without querying Payload Users', async () => {
    mockCallW02.mockResolvedValueOnce(Response.json({
      data: {
        id: 'w02-user-27', username: 'alice27', displayName: 'Alice',
        bio: null, avatar: null,
      },
    }))

    await expect(resolveSocialProfileIdentityId('w02-user-27')).resolves.toBe('w02-user-27')
    expect(mockCallW02).toHaveBeenCalledWith(
      '/internal/identity/profiles/w02-user-27',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(mockGetPayload).not.toHaveBeenCalled()
  })

  it('returns not found when W02 cannot resolve a canonical identity', async () => {
    mockCallW02.mockResolvedValueOnce(Response.json({
      error: { code: 'NOT_FOUND' },
    }, { status: 404 }))

    await expect(resolveSocialProfileIdentityId('w02-user-missing')).rejects.toMatchObject({
      status: 404, code: 'NOT_FOUND',
    })
  })

  it('fails closed when W02 identity lookup is unavailable', async () => {
    mockCallW02.mockResolvedValueOnce(Response.json({
      error: { code: 'SERVICE_UNAVAILABLE' },
    }, { status: 503 }))

    await expect(resolveSocialProfileIdentityId('w02-user-27')).rejects.toMatchObject({
      status: 503, code: 'SERVICE_UNAVAILABLE',
    })
  })

  it('fails closed when a legacy Payload row has no canonical identity mapping', async () => {
    mockGetPayload.mockResolvedValue({
      findByID: vi.fn().mockResolvedValue({ id: 27 }),
      find: vi.fn(),
    })

    await expect(resolveSocialProfileIdentityId('27')).rejects.toMatchObject({
      status: 503, code: 'SERVICE_UNAVAILABLE',
    })
  })

  it('returns not found when neither a legacy Payload ID nor identity mapping resolves', async () => {
    const notFound = Object.assign(new Error('User not found'), { status: 404 })
    mockGetPayload.mockResolvedValue({
      findByID: vi.fn().mockRejectedValue(notFound),
      find: vi.fn().mockResolvedValue({ docs: [] }),
    })

    await expect(resolveSocialProfileIdentityId('27')).rejects.toMatchObject({
      status: 404, code: 'NOT_FOUND',
    })
  })

  it('does not hide legacy Payload database failures behind a not-found response', async () => {
    mockGetPayload.mockResolvedValue({
      findByID: vi.fn().mockRejectedValue(new Error('database unavailable')),
      find: vi.fn(),
    })

    await expect(resolveSocialProfileIdentityId('27')).rejects.toThrow('database unavailable')
  })
})
