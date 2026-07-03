import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * Guards the P2 fan-out cap in `invalidateFeedAfterPostWrite`. Popular accounts
 * used to hammer Redis with O(followers) `SCAN`s per post write. The service
 * now caps DB reads and per-user cache invalidations at `FOLLOWER_INVALIDATION_MAX`.
 */

vi.mock('../repositories/base.repository.js', () => ({
  db: {
    follow: { findMany: vi.fn() },
  },
}))

vi.mock('../helpers/cache.js', () => ({
  CACHE_PREFIX: 'cache:api:v1:',
  cacheDelPattern: vi.fn().mockResolvedValue(0),
}))

vi.mock('../config/logger.js', () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}))

const { db } = await import('../repositories/base.repository.js')
const { cacheDelPattern } = await import('../helpers/cache.js')
const { invalidateFeedAfterPostWrite } = await import('./cacheInvalidation.service.js')

const FOLLOWER_INVALIDATION_MAX = 200

/**
 * Prisma-generated `findMany` typing for `follow` includes every column even
 * though the service only `select`s `followerId`. Fill the extra fields with
 * dummy values — the assertions below only look at `followerId`.
 */
type FakeFollowRow = { followerId: string; followingId: string; createdAt: Date }

function fakeFollowerRows(n: number): FakeFollowRow[] {
  return Array.from({ length: n }, (_, i) => ({
    followerId: `follower-${i}`,
    followingId: 'author-1',
    createdAt: new Date(0),
  }))
}

describe('invalidateFeedAfterPostWrite', () => {
  beforeEach(() => {
    vi.mocked(db.follow.findMany).mockReset()
    vi.mocked(cacheDelPattern).mockClear()
  })

  it('requests only cap+1 follower rows from the DB', async () => {
    vi.mocked(db.follow.findMany).mockResolvedValue([])

    await invalidateFeedAfterPostWrite('author-1', 'PUBLIC')

    const args = vi.mocked(db.follow.findMany).mock.calls[0]?.[0]
    expect(args?.take).toBe(FOLLOWER_INVALIDATION_MAX + 1)
    expect(args?.orderBy).toEqual({ createdAt: 'desc' })
  })

  it('invalidates only the author + capped follower feeds when audience exceeds the cap', async () => {
    const oversize = FOLLOWER_INVALIDATION_MAX + 25
    vi.mocked(db.follow.findMany).mockResolvedValue(fakeFollowerRows(oversize))

    await invalidateFeedAfterPostWrite('author-1', 'FRIENDS')

    const feedPatterns = vi
      .mocked(cacheDelPattern)
      .mock.calls.map((call) => call[0])
      .filter((p): p is string => typeof p === 'string' && p.includes('feed:'))

    const uniqueFeedUsers = new Set(feedPatterns.map((p) => p.match(/feed:([^:]+):/)?.[1]))
    expect(uniqueFeedUsers.has('author-1')).toBe(true)
    expect(uniqueFeedUsers.size).toBe(FOLLOWER_INVALIDATION_MAX + 1)
  })

  it('never touches the public timeline flush for non-PUBLIC posts', async () => {
    vi.mocked(db.follow.findMany).mockResolvedValue(fakeFollowerRows(5))

    await invalidateFeedAfterPostWrite('author-1', 'PRIVATE')

    const patterns = vi.mocked(cacheDelPattern).mock.calls.map((call) => String(call[0]))
    expect(patterns.some((p) => p.startsWith('cache:api:v1:feed:*:all:'))).toBe(false)
    expect(patterns.some((p) => p.startsWith('cache:api:v1:explore-route-posts:'))).toBe(false)
  })
})
