import { describe, expect, it, vi } from 'vitest'
import { resolveUsernameRedirectTarget } from './username-redirects.js'

describe('W02 username redirect authority', () => {
  it('resolves only the active previous handle for an active Better Auth identity', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ targetUsername: 'NewHandle' }] })
    const result = await resolveUsernameRedirectTarget({ query } as never, ' OldHandle ', new Date('2026-12-01T00:00:00.000Z'))
    expect(result).toEqual({ targetUsername: 'NewHandle' })
    expect(query).toHaveBeenCalledWith(expect.stringContaining('s.redirect_eligible = TRUE'), ['oldhandle', new Date('2026-12-01T00:00:00.000Z')])
    expect(query.mock.calls[0]?.[0]).toContain('u.account_state = \'ACTIVE\'')
    expect(query.mock.calls[0]?.[0]).toContain('lower(u.username) = lower(s.changed_username)')
  })

  it('does not query for malformed or non-ASCII handles', async () => {
    const query = vi.fn()
    await expect(resolveUsernameRedirectTarget({ query } as never, 'bad/name')).resolves.toBeNull()
    await expect(resolveUsernameRedirectTarget({ query } as never, 'NéwHandle')).resolves.toBeNull()
    expect(query).not.toHaveBeenCalled()
  })

  it('does not redirect a handle to itself or return malformed database values', async () => {
    const selfQuery = vi.fn().mockResolvedValue({ rows: [{ targetUsername: 'OldHandle' }] })
    await expect(resolveUsernameRedirectTarget({ query: selfQuery } as never, 'OldHandle')).resolves.toBeNull()
    const invalidQuery = vi.fn().mockResolvedValue({ rows: [{ targetUsername: 'bad/name' }] })
    await expect(resolveUsernameRedirectTarget({ query: invalidQuery } as never, 'OldHandle')).resolves.toBeNull()
  })

  it('returns no redirect when the lease is absent, expired, ineligible or account is not active', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    await expect(resolveUsernameRedirectTarget({ query } as never, 'OldHandle')).resolves.toBeNull()
  })
})
