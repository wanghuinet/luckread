import { describe, expect, it, vi } from 'vitest'
import { normalizeMentionHandles, resolveCanonicalMentionTargets } from './mention-identity.js'

describe('W02 canonical mention identity resolver', () => {
  it('normalizes, de-duplicates and bounds handles', () => {
    expect(normalizeMentionHandles([' Alice01 ', 'alice01', 'Bob123'])).toEqual(['alice01', 'bob123'])
    expect(normalizeMentionHandles(['short'])).toBeNull()
    expect(normalizeMentionHandles(new Array(21).fill('handle1'))).toBeNull()
    expect(normalizeMentionHandles(['alice01', 42])).toBeNull()
  })

  it('resolves active canonical Better Auth users in one query and preserves request order', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [
      { id: 'user-bob', username: 'Bob123' },
      { id: 'user-alice', username: 'Alice01' },
    ] })
    await expect(resolveCanonicalMentionTargets({ query }, ['alice01', 'bob123']))
      .resolves.toEqual([
        { userId: 'user-alice', handle: 'Alice01' },
        { userId: 'user-bob', handle: 'Bob123' },
      ])
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0][1]).toEqual([['alice01', 'bob123'], 'ACTIVE'])
  })

  it('returns no rows for an empty input without querying the database', async () => {
    const query = vi.fn()
    await expect(resolveCanonicalMentionTargets({ query }, [])).resolves.toEqual([])
    expect(query).not.toHaveBeenCalled()
  })

  it('ignores malformed identity rows rather than emitting unstable identifiers', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [
      { id: '', username: 'Alice01' },
      { id: 'user-ok', username: 'Alice01' },
    ] })
    await expect(resolveCanonicalMentionTargets({ query }, ['alice01']))
      .resolves.toEqual([{ userId: 'user-ok', handle: 'Alice01' }])
  })
})
