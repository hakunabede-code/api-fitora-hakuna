import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * An app that opens refreshes its session, then sends several requests at once with the new
 * token. The rate limiter counts those per person only if the token is already known.
 */

const refreshSession = vi.fn()
const getUser = vi.fn()
vi.mock('../../config/supabase.js', () => ({
  supabase: { auth: { refreshSession: (...a: unknown[]) => refreshSession(...a), getUser: (...a: unknown[]) => getUser(...a) } },
  supabaseAdmin: { auth: { admin: {} } },
}))
const stored = new Map<string, unknown>()
vi.mock('../../helpers/cache.js', () => ({
  stableHash: (value: string) => `hash-of-${value.length}-${value.slice(-3)}`,
  cacheGet: async (key: string) => stored.get(key) ?? null,
  cacheSet: async (key: string, value: unknown) => void stored.set(key, value),
}))
vi.mock('../../redis/accessTokenBlacklist.js', () => ({ blacklistAccessToken: vi.fn() }))
vi.mock('../../redis/refreshTokenRotation.js', () => ({
  finalizeRefreshRotation: vi.fn(),
  getUserIdForActiveRefresh: async () => 'user-a',
  registerRefreshTokenFingerprint: vi.fn(),
  revokeRefreshTokenFingerprint: vi.fn(),
}))
vi.mock('../../repositories/user.repository.js', () => ({ userRepository: { findUnique: vi.fn() } }))
vi.mock('../../config/logger.js', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

const { refreshTokens } = await import('./session.service.js')
const { cachedAuthUserForToken } = await import('../../redis/authTokenCache.js')

const answer = (userId: string, accessToken: string) => ({
  data: {
    user: { id: userId, email: 'a@fitora.test', email_confirmed_at: '2026-12-01T00:00:00Z', user_metadata: {} },
    session: { access_token: accessToken, refresh_token: 'next', expires_at: 1_800_000_000 },
  },
  error: null,
})

beforeEach(() => {
  stored.clear()
  vi.clearAllMocks()
})

describe('refreshTokens', () => {
  it('knows the new token at once, without asking Supabase who it belongs to', async () => {
    refreshSession.mockResolvedValue(answer('user-a', 'new-token-1'))
    await refreshTokens('old')
    expect((await cachedAuthUserForToken('new-token-1'))?.id).toBe('user-a')
    expect(getUser).not.toHaveBeenCalled()
    expect([...stored.keys()].join()).not.toContain('new-token-1')
  })

  it('does not trust a token from a refresh it turned down', async () => {
    refreshSession.mockResolvedValue(answer('someone-else', 'new-token-2'))
    await expect(refreshTokens('old')).rejects.toMatchObject({ statusCode: 401 })
    expect(await cachedAuthUserForToken('new-token-2')).toBeNull()
  })
})
