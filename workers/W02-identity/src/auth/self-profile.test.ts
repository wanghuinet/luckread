import { describe, expect, it, vi } from 'vitest'
import { readSelfIdentityProfile, selfProfileEtag, updateSelfIdentityProfile } from './self-profile.js'

const row = {
  id: 'user-1', username: 'alice01', email: 'alice@example.test', name: 'Alice',
  bio: 'Hello', image: 'https://cdn.example/avatar.png', locale: 'en-US',
  timezone: 'America/Los_Angeles', account_state: 'ACTIVE', updated_at: '2026-12-17T00:00:00.000Z',
}

describe('W02 self profile authority', () => {
  it('reads only the active authenticated identity row', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [row] })
    await expect(readSelfIdentityProfile({ query }, 'user-1')).resolves.toEqual({
      id: 'user-1', username: 'alice01', email: 'alice@example.test', displayName: 'Alice',
      bio: 'Hello', avatar: 'https://cdn.example/avatar.png', locale: 'en-US',
      timezone: 'America/Los_Angeles', updatedAt: '2026-12-17T00:00:00.000Z',
    })
    expect(query.mock.calls[0][1]).toEqual(['user-1', 'ACTIVE'])
  })

  it('updates the Better Auth user row with compare-and-set semantics', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [{ ...row, name: 'Alice New', bio: 'Updated' }] })
    const etag = await selfProfileEtag({
      id: row.id, username: row.username, email: row.email, displayName: row.name,
      bio: row.bio, avatar: row.image, locale: row.locale, timezone: row.timezone, updatedAt: row.updated_at,
    })
    const updated = await updateSelfIdentityProfile({ query }, 'user-1', {
      displayName: 'Alice New', bio: 'Updated',
    }, etag.replace(/^W\//, ''))
    expect(updated?.displayName).toBe('Alice New')
    expect(query).toHaveBeenCalledTimes(2)
    expect(String(query.mock.calls[1][0])).toContain('IS NOT DISTINCT FROM')
    expect(String(query.mock.calls[1][0])).toContain('updated_at = $13')
    expect(query.mock.calls[1][1]).toContain('ACTIVE')
  })

  it('binds the ETag to the persisted row version to prevent change-and-revert replay', async () => {
    const base = {
      id: row.id, username: row.username, email: row.email, displayName: row.name,
      bio: row.bio, avatar: row.image, locale: row.locale, timezone: row.timezone,
    }
    const first = await selfProfileEtag({ ...base, updatedAt: '2026-12-17T00:00:00.000Z' })
    const later = await selfProfileEtag({ ...base, updatedAt: '2026-12-17T00:00:01.000Z' })
    expect(later).not.toBe(first)
  })

  it('rejects stale ETags without issuing an UPDATE', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [row] })
    await expect(updateSelfIdentityProfile({ query }, 'user-1', { bio: 'stale' }, '"stale"'))
      .rejects.toThrow('PROFILE_PRECONDITION_FAILED')
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('rejects unsupported fields and overlong profile data', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [row] })
    const etag = await selfProfileEtag({
      id: row.id, username: row.username, email: row.email, displayName: row.name,
      bio: row.bio, avatar: row.image, locale: row.locale, timezone: row.timezone, updatedAt: row.updated_at,
    })
    await expect(updateSelfIdentityProfile({ query }, 'user-1', { email: 'takeover@example.test' }, etag))
      .rejects.toThrow('PROFILE_FIELDS_INVALID')
    await expect(updateSelfIdentityProfile({ query }, 'user-1', { bio: 'x'.repeat(301) }, etag))
      .rejects.toThrow('PROFILE_FIELD_TOO_LONG:bio')
    await expect(updateSelfIdentityProfile({ query }, 'user-1', { displayName: '   ' }, etag))
      .rejects.toThrow('PROFILE_DISPLAY_NAME_REQUIRED')
  })
})
