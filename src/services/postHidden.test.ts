import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A post hidden by staff must disappear everywhere except for its author. One
 * missed query means it is still on screen, so every read path is listed here.
 * The real `where` each one sends is run against a hidden and a visible row.
 */

const m = vi.hoisted(() => ({
  postFindMany: vi.fn(),
  postFindUnique: vi.fn(),
  postFindFirst: vi.fn(),
  postCount: vi.fn(),
  saveFindMany: vi.fn(),
  saveCount: vi.fn(),
  saveCreate: vi.fn(),
  likeFindMany: vi.fn(),
  likeCount: vi.fn(),
  queryRaw: vi.fn(),
  userFindFirst: vi.fn(),
  followFindFirst: vi.fn(),
  followFindMany: vi.fn(),
}))

vi.mock('../repositories/base.repository.js', () => ({
  db: {
    post: { findMany: m.postFindMany, findUnique: m.postFindUnique, findFirst: m.postFindFirst, count: m.postCount },
    postSave: { findMany: m.saveFindMany, count: m.saveCount, create: m.saveCreate },
    postLike: { findMany: m.likeFindMany, count: m.likeCount },
    user: { findFirst: m.userFindFirst },
    follow: { findFirst: m.followFindFirst, findMany: m.followFindMany },
    $queryRaw: m.queryRaw,
  },
}))
vi.mock('../helpers/cache.js', async (original) => ({
  ...(await original<typeof import('../helpers/cache.js')>()),
  cacheGet: async () => null,
  cacheSet: async () => {},
}))
vi.mock('./postImageUrl.service.js', () => ({
  batchResolvePostImageUrls: async () => [],
  resolvePostImageUrl: async () => null,
  normalizeIncomingPostImageUrl: () => undefined,
}))

const postsService = await import('./posts.service.js')
const { listPublicFeed, getPublicPost, setPostFeatured } = await import('./publicFeed.service.js')
const { listPublicPostsByUsername } = await import('./follows.service.js')

type Row = { userId: string; visibility: string; hiddenAt: Date | null }
type Where = Record<string, unknown>

/** Enough of Prisma's filter semantics for these fields. Relation filters (followers etc.) count as true. */
function matches(where: Where | undefined, row: Row): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return ([value].flat() as Where[]).every((w) => matches(w, row))
    if (key === 'OR') return (value as Where[]).some((w) => matches(w, row))
    if (key === 'NOT') return !matches(value as Where, row)
    if (key === 'hiddenAt') return value === null ? row.hiddenAt === null : row.hiddenAt !== null
    if (key === 'userId') return value === row.userId
    if (key === 'visibility') {
      return typeof value === 'string' ? value === row.visibility : (value as { in: string[] }).in.includes(row.visibility)
    }
    return true
  })
}

const AUTHOR = 'author-id'
const VIEWER = 'viewer-id'
const visible: Row = { userId: AUTHOR, visibility: 'PUBLIC', hiddenAt: null }
const hidden: Row = { userId: AUTHOR, visibility: 'PUBLIC', hiddenAt: new Date() }

beforeEach(() => {
  vi.clearAllMocks()
  for (const fn of [m.postFindMany, m.saveFindMany, m.likeFindMany, m.followFindMany, m.queryRaw]) fn.mockResolvedValue([])
  for (const fn of [m.postCount, m.saveCount, m.likeCount]) fn.mockResolvedValue(0)
  m.userFindFirst.mockResolvedValue({ userId: AUTHOR })
  m.followFindFirst.mockResolvedValue(null)
  m.postFindFirst.mockResolvedValue(null)
})

const expectHiddenFromOthers = (where: Where) => {
  expect(matches(where, visible), 'visible post should still show').toBe(true)
  expect(matches(where, hidden), 'hidden post must not show').toBe(false)
}

describe('feeds', () => {
  it('the main feed drops it', async () => {
    await postsService.listPosts({ page: 1, limit: 10, feed: 'all' }, VIEWER)
    expectHiddenFromOthers(m.postFindMany.mock.calls[0]![0].where)
  })

  it('the following feed drops it for others and keeps it for its author', async () => {
    await postsService.listPosts({ page: 1, limit: 10, feed: 'following' }, VIEWER)
    expectHiddenFromOthers(m.postFindMany.mock.calls[0]![0].where)
    m.postFindMany.mockClear()
    await postsService.listPosts({ page: 1, limit: 10, feed: 'following' }, AUTHOR)
    expect(matches(m.postFindMany.mock.calls[0]![0].where, hidden)).toBe(true)
  })

  it('explore routes (raw SQL) drops it', async () => {
    await postsService.listExploreRoutePosts({ page: 1, limit: 10 }, VIEWER)
    const sql = m.queryRaw.mock.calls[0]![0] as { strings: string[] }
    expect(sql.strings.join(' ')).toContain('p.hidden_at IS NULL')
  })

  it('saved and liked lists drop it', async () => {
    await postsService.listSavedPosts({ page: 1, limit: 10 }, VIEWER)
    expectHiddenFromOthers(m.saveFindMany.mock.calls[0]![0].where.post)
    await postsService.listLikedPosts({ page: 1, limit: 10 }, VIEWER)
    expectHiddenFromOthers(m.likeFindMany.mock.calls[0]![0].where.post)
  })
})

describe('profiles', () => {
  it('hidden from a visitor and a signed-out reader', async () => {
    await listPublicPostsByUsername('author', { page: 1, limit: 10 }, VIEWER)
    expectHiddenFromOthers(m.postFindMany.mock.calls[0]![0].where)
    expectHiddenFromOthers(m.postCount.mock.calls[0]![0].where)
    m.postFindMany.mockClear()
    await listPublicPostsByUsername('author', { page: 1, limit: 10 })
    expectHiddenFromOthers(m.postFindMany.mock.calls[0]![0].where)
  })

  it('still on the author\'s own profile', async () => {
    await listPublicPostsByUsername('author', { page: 1, limit: 10 }, AUTHOR)
    expect(matches(m.postFindMany.mock.calls[0]![0].where, hidden)).toBe(true)
  })
})

describe('signed-out Explore', () => {
  it('curated list and share page drop it', async () => {
    await listPublicFeed({ limit: 10 }).catch(() => {})
    for (const [args] of m.postFindMany.mock.calls) expect(matches(args.where, hidden)).toBe(false)
    await getPublicPost('p1').catch(() => {})
    expect(matches(m.postFindFirst.mock.calls[0]![0].where, hidden)).toBe(false)
  })

  it('cannot be featured', async () => {
    await setPostFeatured('p1', true).catch(() => {})
    expect(matches(m.postFindFirst.mock.calls[0]![0].where, hidden)).toBe(false)
  })
})

describe('opening or acting on it directly', () => {
  const row = { ...hidden, id: 'p1', user: {}, activity: null, likes: [], _count: { likes: 0, comments: 0 } }

  it('a direct link is a 404 for others', async () => {
    m.postFindUnique.mockResolvedValue(row)
    await expect(postsService.getPost('p1', VIEWER)).rejects.toMatchObject({ errorCode: 'POST_NOT_FOUND_404' })
  })

  it('its author can still open it', async () => {
    m.postFindUnique.mockResolvedValue({ ...row, userId: VIEWER })
    const outcome = await postsService.getPost('p1', VIEWER).catch((e: { errorCode?: string }) => e.errorCode)
    expect(outcome).not.toBe('POST_NOT_FOUND_404')
  })

  it.each([
    ['like', () => postsService.toggleLike('p1', VIEWER)],
    ['save', () => postsService.savePost('p1', VIEWER)],
    ['comment', () => postsService.addComment('p1', VIEWER, 'hi')],
    ['report', () => postsService.reportPost('p1', VIEWER, { category: 'spam' })],
  ])('others cannot %s it', async (_name, act) => {
    m.postFindUnique.mockResolvedValue(row)
    await expect(act()).rejects.toMatchObject({ errorCode: 'POST_NOT_FOUND_404' })
  })
})
