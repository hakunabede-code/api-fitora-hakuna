import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { User } from '@supabase/supabase-js'
import { getLoginHint } from './credentials.service.js'
import { findAuthUserByEmail } from './authUserLookup.js'

vi.mock('./authUserLookup.js', () => ({
  findAuthUserByEmail: vi.fn(),
}))

describe('getLoginHint', () => {
  beforeEach(() => {
    vi.mocked(findAuthUserByEmail).mockReset()
  })

  it('returns none for empty email', async () => {
    await expect(getLoginHint('   ')).resolves.toEqual({ accountKind: 'none' })
    expect(findAuthUserByEmail).not.toHaveBeenCalled()
  })

  it('returns none when user not found', async () => {
    vi.mocked(findAuthUserByEmail).mockResolvedValue(null)
    await expect(getLoginHint('a@b.com')).resolves.toEqual({ accountKind: 'none' })
  })

  it('returns oauth_only when Supabase user has only non-email identities', async () => {
    const u = {
      identities: [{ provider: 'google' }],
    } as User
    vi.mocked(findAuthUserByEmail).mockResolvedValue(u)
    await expect(getLoginHint('x@y.com')).resolves.toEqual({ accountKind: 'oauth_only' })
  })

  it('returns password when user has email identity', async () => {
    const u = {
      identities: [{ provider: 'email' }],
    } as User
    vi.mocked(findAuthUserByEmail).mockResolvedValue(u)
    await expect(getLoginHint('x@y.com')).resolves.toEqual({ accountKind: 'password' })
  })
})
