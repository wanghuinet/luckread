import { describe, expect, it, vi } from 'vitest'
import { readPublicIdentityProfile } from './public-profile.js'

describe('W02 public identity profile reader', () => {
  it('returns only allowlisted public fields for an active identity', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{
      id: 'user-1', username: 'alice01', name: 'Alice', bio: 'Hello',
      image: 'https://cdn.example/avatar.png', email: 'private@example.com',
    }] })
    await expect(readPublicIdentityProfile({ query }, 'user-1')).resolves.toEqual({
      id: 'user-1', username: 'alice01', displayName: 'Alice',
      bio: 'Hello', avatar: 'https://cdn.example/avatar.png',
    })
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0][1]).toEqual(['user-1', 'ACTIVE'])
  })

  it('returns null for missing, inactive, or malformed identity rows', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    await expect(readPublicIdentityProfile({ query }, 'unknown')).resolves.toBeNull()
    expect(query).toHaveBeenCalledTimes(1)
  })
})
