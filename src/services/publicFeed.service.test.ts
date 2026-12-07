import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Featuring: a pick leads the signed-out reel for seven days, then the post takes its place by date again. */

const m = vi.hoisted(() => ({
  postFindMany: vi.fn(),
  postFindFirst: vi.fn(),
  postUpdate: vi.fn(),
  postCount: vi.fn(),
}))

vi.mock('../repositories/base.repository.js', () => ({
  db: { post: { findMany: m.postFindMany, findFirst: m.postFindFirst, update: m.postUpdate, count: m.postCount } },
}))
vi.mock('../helpers/cache.js', () => ({
  CACHE_PREFIX: 'test:',
  cacheGet: async () => null,
  cacheSet: async () => {},
  cacheDel: async () => {},
}))
vi.mock('../config/logger.js', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('./auth/userPayload.js', () => ({ profilePictureDocs: {} }))
vi.mock('./postImageUrl.service.js', () => ({ batchResolvePostImages: async (rows: unknown[]) => rows.map(() => ({})) }))
vi.mock('./feedSerialization.js', () => ({
  feedListActivitySelect: {},
  serializeActivityForFeedWithViewer: () => null,
  toPostAuthorUser: (user: unknown) => user,
}))

const { FEATURE_DAYS, featuredUntil, listPostsForAdmin, listPublicFeed, setPostFeatured } = await import('./publicFeed.service.js')

const NOW = new Date('2026-12-07T04:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY)
const CUTOFF = daysAgo(FEATURE_DAYS)

const publicRow = (id: string, featuredAt: Date | null) => ({
  id,
  userId: `user-${id}`,
  content: id,
  imageUrl: 'photo',
  imageUrl2: null,
  locationLabel: null,
  createdAt: daysAgo(1),
  featuredAt,
  user: { userId: `user-${id}`, username: id, name: null, type: 'ATHLETE', documents: [] },
  activity: null,
  _count: { likes: 0, comments: 0 },
})

const adminRow = (id: string, featuredAt: Date | null) => ({
  id,
  content: id,
  imageUrl: 'photo',
  imageUrl2: null,
  visibility: 'PUBLIC',
  createdAt: daysAgo(30),
  featuredAt,
  hiddenAt: null,
  activityId: null,
  user: { username: id, name: null, status: 'ACTIVE', deletedAt: null },
  _count: { likes: 0, comments: 0, reports: 0 },
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('the signed-out reel', () => {
  it('keeps a pick on top for seven days, then puts it back in date order', async () => {
    m.postFindMany
      .mockResolvedValueOnce([{ id: 'picked' }])
      .mockResolvedValueOnce([{ id: 'ended' }, { id: 'plain' }])
      .mockResolvedValueOnce([publicRow('plain', null), publicRow('ended', daysAgo(10)), publicRow('picked', daysAgo(2))])

    const { items } = await listPublicFeed({ limit: 10 })

    const [picks, fill] = m.postFindMany.mock.calls.map((c) => c[0].where)
    expect(picks.featuredAt).toEqual({ gte: CUTOFF })
    // A post whose feature ended is no longer kept out of the date-ordered part.
    expect(fill.id).toEqual({ notIn: ['picked'] })
    expect(fill).not.toHaveProperty('featuredAt')

    expect(items.map((p) => [p.id, p.featured])).toEqual([
      ['picked', true],
      ['ended', false],
      ['plain', false],
    ])
  })

  it('ends a feature exactly seven days after it was picked', () => {
    expect(featuredUntil(daysAgo(2))).toEqual(new Date(daysAgo(2).getTime() + 7 * DAY))
    expect(featuredUntil(new Date(CUTOFF.getTime() + 1000))).not.toBeNull()
    expect(featuredUntil(CUTOFF)).toBeNull()
    expect(featuredUntil(null)).toBeNull()
  })
})

describe('curation in the admin site', () => {
  const list = (query: { featured?: boolean; search?: string }) =>
    listPostsForAdmin({ page: 1, limit: 20, actorType: 'SUPER_ADMIN', ...query })

  beforeEach(() => {
    m.postFindMany.mockResolvedValue([])
    m.postCount.mockResolvedValue(0)
  })

  it('lists running features as Featured, and ended ones with the rest', async () => {
    await list({ featured: true })
    expect(m.postFindMany.mock.calls[0]![0].where.featuredAt).toEqual({ gte: CUTOFF })

    await list({ featured: false, search: 'run' })
    const where = m.postFindMany.mock.calls[1]![0].where
    expect(where).not.toHaveProperty('featuredAt')
    expect(where.AND).toEqual([
      { OR: [{ featuredAt: null }, { featuredAt: { lt: CUTOFF } }] },
      {
        OR: [
          { content: { contains: 'run', mode: 'insensitive' } },
          { user: { username: { contains: 'run', mode: 'insensitive' } } },
        ],
      },
    ])
  })

  it('shows an ended feature as not featured, and says when a running one ends', async () => {
    m.postFindMany.mockResolvedValue([adminRow('running', daysAgo(2)), adminRow('ended', daysAgo(9))])
    const { items } = await list({})
    expect(items[0]).toMatchObject({ featuredAt: daysAgo(2), featuredUntil: new Date(daysAgo(2).getTime() + 7 * DAY) })
    expect(items[1]).toMatchObject({ featuredAt: null, featuredUntil: null })
  })

  it('a new pick runs for seven days from now', async () => {
    m.postFindFirst.mockResolvedValue({ id: 'p1' })
    m.postUpdate.mockResolvedValue({ id: 'p1', featuredAt: NOW })
    expect(await setPostFeatured('p1', true)).toEqual({ id: 'p1', featuredAt: NOW, featuredUntil: new Date(NOW.getTime() + 7 * DAY) })
  })
})
