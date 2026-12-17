import { beforeEach, describe, expect, it, vi } from 'vitest'

const { find, callW02 } = vi.hoisted(() => ({ find: vi.fn(), callW02: vi.fn() }))

vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ find })),
}))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('../../src/auth/w02-session-client.js', () => ({ callW02 }))

import {
  enrichCommentListAuthors,
  enrichContentListAuthors,
} from '../../src/lib/enrich-public-authors.js'

const publicProfile = {
  id: 'identity-1',
  username: 'reader1',
  displayName: 'Reader One',
  bio: 'Public bio',
  avatar: '/media/avatar-1',
}

describe('batched public author enrichment', () => {
  beforeEach(() => {
    find.mockReset()
    callW02.mockReset()
    callW02.mockResolvedValue(Response.json({ data: [publicProfile] }))
  })

  it('hydrates canonical content author IDs from W02 in one batch without querying Payload Users', async () => {
    const response = Response.json({
      data: {
        items: [
          { id: 'content-1', creatorId: 'identity-1', title: 'One' },
          { id: 'content-2', ownerUserId: 'identity-1', title: 'Two' },
        ],
        nextCursor: null,
        hasMore: false,
      },
      requestId: 'req-content-list',
    })

    const enriched = await enrichContentListAuthors(response)
    const body = await enriched.json() as {
      data: { items: Array<{ creator?: Record<string, unknown> }> }
      requestId: string
    }

    expect(find).not.toHaveBeenCalled()
    expect(callW02).toHaveBeenCalledTimes(1)
    expect(callW02).toHaveBeenCalledWith(
      '/internal/identity/profiles/resolve',
      expect.objectContaining({
        method: 'POST',
        body: { userIds: ['identity-1'] },
      }),
    )
    expect(body.data.items[0].creator).toMatchObject({
      id: 'identity-1',
      username: 'reader1',
      displayName: 'Reader One',
      avatar: '/media/avatar-1',
    })
    expect(body.data.items[1].creator?.username).toBe('reader1')
    expect(JSON.stringify(body)).not.toContain('private')
    expect(body.requestId).toBe('req-content-list')
  })

  it('replaces hydrated Payload profile fields with the W02 allowlist', async () => {
    const response = Response.json({
      data: {
        items: [{
          id: 'content-stale',
          creatorId: 'identity-1',
          creator: {
            id: 'identity-1', username: 'oldname', displayName: 'Stale Name',
            avatar: '/old.png', email: 'private@example.com',
          },
        }],
      },
      requestId: 'req-stale',
    })

    const enriched = await enrichContentListAuthors(response)
    const body = await enriched.json() as {
      data: { items: Array<{ creator?: Record<string, unknown> }> }
    }

    expect(body.data.items[0].creator).toEqual({
      id: 'identity-1', username: 'reader1', displayName: 'Reader One', avatar: '/media/avatar-1',
    })
    expect(JSON.stringify(body)).not.toContain('private@example.com')
    expect(body.data.items[0].creator?.username).not.toBe('oldname')
  })

  it('hydrates comment authors through W02 canonical public profiles', async () => {
    const response = Response.json({
      data: {
        items: [{ id: 'comment-1', authorUserId: 'identity-1', body: 'Hello' }],
        nextCursor: null,
        hasMore: false,
      },
      requestId: 'req-comments',
    })

    const enriched = await enrichCommentListAuthors(response)
    const body = await enriched.json() as {
      data: { items: Array<{ author?: Record<string, unknown> }> }
    }

    expect(find).not.toHaveBeenCalled()
    expect(body.data.items[0].author).toMatchObject({
      id: 'identity-1',
      username: 'reader1',
      displayName: 'Reader One',
      avatar: '/media/avatar-1',
    })
  })

  it('uses Payload only to translate a numeric legacy content reference, then reads the profile from W02', async () => {
    find.mockResolvedValueOnce({ docs: [{ id: 27, identityId: 'identity-1' }] })
    const response = Response.json({
      data: { items: [{ id: 'content-legacy', creatorId: '27', title: 'Legacy' }] },
      requestId: 'req-legacy',
    })

    const enriched = await enrichContentListAuthors(response)
    const body = await enriched.json() as {
      data: { items: Array<{ creator?: Record<string, unknown> }> }
    }

    expect(find).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'users',
      where: { id: { in: ['27'] } },
      select: { id: true, identityId: true },
    }))
    expect(callW02).toHaveBeenCalledWith(
      '/internal/identity/profiles/resolve',
      expect.objectContaining({ body: { userIds: ['identity-1'] } }),
    )
    expect(body.data.items[0].creator).toMatchObject({
      id: '27', username: 'reader1', displayName: 'Reader One',
    })
  })

  it('keeps the original successful response when W02 profile lookup fails', async () => {
    callW02.mockRejectedValue(new Error('W02 unavailable'))
    const response = Response.json({
      data: { items: [{ id: 'content-1', creatorId: 'identity-1', creator: { id: 'identity-1', username: 'stale', displayName: 'Stale', avatar: '/stale.png' } }] },
      requestId: 'req-fallback',
    })

    const enriched = await enrichContentListAuthors(response)

    expect(enriched.status).toBe(200)
    expect(await enriched.json()).toEqual({
      data: { items: [{ id: 'content-1', creatorId: 'identity-1', creator: { id: 'identity-1' } }] },
      requestId: 'req-fallback',
    })
  })
})
