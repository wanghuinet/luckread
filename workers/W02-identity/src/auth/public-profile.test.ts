import { describe, expect, it, vi } from 'vitest'
import {
  normalizePublicProfileUserIds,
  readAuthoritativeAccountState,
  readPublicIdentityProfile,
  readPublicIdentityProfileByUsername,
  readPublicIdentityProfiles,
} from './public-profile.js'

describe('W02 public identity profile readers', () => {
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

  it('resolves a username case-insensitively from the active Better Auth user table', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{
      id: 'user-2', username: 'Alice02', name: 'Alice Two', bio: null, image: null,
    }] })
    await expect(readPublicIdentityProfileByUsername({ query }, ' alice02 ')).resolves.toEqual({
      id: 'user-2', username: 'Alice02', displayName: 'Alice Two', bio: null, avatar: null,
    })
    expect(query.mock.calls[0][1]).toEqual(['alice02', 'ACTIVE'])
  })

  it('rejects invalid usernames without querying the database', async () => {
    const query = vi.fn()
    await expect(readPublicIdentityProfileByUsername({ query }, 'bad-name')).resolves.toBeNull()
    expect(query).not.toHaveBeenCalled()
  })

  it('normalizes, bounds and deduplicates a public profile batch', () => {
    expect(normalizePublicProfileUserIds([' user-1 ', 'user-1', 'user_2'])).toEqual(['user-1', 'user_2'])
    expect(normalizePublicProfileUserIds('user-1')).toBeNull()
    expect(normalizePublicProfileUserIds(['invalid id'])).toBeNull()
    expect(normalizePublicProfileUserIds(Array.from({ length: 101 }, (_, i) => 'user-' + i))).toBeNull()
  })

  it('resolves a batch with one query and preserves request order', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [
      { id: 'user-2', username: 'alice02', name: 'Alice Two', bio: null, image: null },
      { id: 'user-1', username: 'alice01', name: 'Alice One', bio: 'Hello', image: '/a.png' },
    ] })
    await expect(readPublicIdentityProfiles({ query }, ['user-1', 'user-2'])).resolves.toEqual([
      { id: 'user-1', username: 'alice01', displayName: 'Alice One', bio: 'Hello', avatar: '/a.png' },
      { id: 'user-2', username: 'alice02', displayName: 'Alice Two', bio: null, avatar: null },
    ])
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0][1]).toEqual([['user-1', 'user-2'], 'ACTIVE'])
  })

  it('returns an empty batch without querying and filters missing identities', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    await expect(readPublicIdentityProfiles({ query }, [])).resolves.toEqual([])
    await expect(readPublicIdentityProfiles({ query }, ['missing-user'])).resolves.toEqual([])
    expect(query).toHaveBeenCalledTimes(1)
  })
  it('reads the canonical account state and monotonic version from the Better Auth user row', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{
      id: 'user-3', account_state: 'FROZEN', account_state_version: '9',
    }] })
    await expect(readAuthoritativeAccountState({ query }, 'user-3')).resolves.toEqual({
      userId: 'user-3', accountState: 'FROZEN', accountStateVersion: 9,
    })
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0][1]).toEqual(['user-3'])
  })

  it('rejects invalid identity ids without a database query and fails on invalid versions', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 'user-4', account_state: 'ACTIVE', account_state_version: 0 }] })
    await expect(readAuthoritativeAccountState({ query }, 'bad id')).resolves.toBeNull()
    expect(query).not.toHaveBeenCalled()
    await expect(readAuthoritativeAccountState({ query }, 'user-4')).rejects.toThrow('ACCOUNT_STATE_VERSION_INVALID')
  })

})
