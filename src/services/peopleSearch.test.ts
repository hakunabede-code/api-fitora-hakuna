import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Explore search: who can be found, and in what order. */

const m = vi.hoisted(() => ({ userFindMany: vi.fn() }))

vi.mock('../repositories/base.repository.js', () => ({
  db: { user: { findMany: m.userFindMany } },
}))
vi.mock('../helpers/cache.js', async (original) => ({
  ...(await original<typeof import('../helpers/cache.js')>()),
  cacheGet: async () => null,
  cacheSet: async () => {},
}))
vi.mock('./postImageUrl.service.js', () => ({
  batchResolvePostImages: async () => [],
  normalizePostImages: () => ({ imageUrl: null, imageUrl2: null }),
}))

const { searchPeople } = await import('./follows.service.js')

const person = (username: string) => ({ userId: `id-${username}`, username, name: null, trainerProfile: null })

beforeEach(() => {
  vi.clearAllMocks()
  m.userFindMany.mockResolvedValue([])
})

describe('searchPeople', () => {
  it('matches part of a username or a name, whatever the case', async () => {
    await searchPeople('  Ami ', 10, 'viewer')
    const where = m.userFindMany.mock.calls[0]![0].where
    expect(where.OR).toEqual([
      { username: { contains: 'Ami', mode: 'insensitive' } },
      { name: { contains: 'Ami', mode: 'insensitive' } },
    ])
  })

  it('finds active athletes and trainers only, never the viewer', async () => {
    await searchPeople('ami', 10, 'viewer')
    const where = m.userFindMany.mock.calls[0]![0].where
    expect(where).toMatchObject({ deletedAt: null, status: 'ACTIVE', type: { in: ['ATHLETE', 'TRAINER'] }, userId: { not: 'viewer' } })
  })

  it('has no viewer to leave out for a guest', async () => {
    await searchPeople('ami', 10)
    expect(m.userFindMany.mock.calls[0]![0].where).not.toHaveProperty('userId')
  })

  it('puts usernames that start with the term first, then keeps the most-followed order', async () => {
    // Already ordered by followers by the query.
    m.userFindMany.mockResolvedValue([person('runner_amir'), person('amirul'), person('coach_amy'), person('amira')])
    const found = await searchPeople('ami', 10)
    expect(found.map((p) => p.username)).toEqual(['amirul', 'amira', 'runner_amir', 'coach_amy'])
  })

  it('returns at most the limit', async () => {
    m.userFindMany.mockResolvedValue(Array.from({ length: 30 }, (_, i) => person(`ami${i}`)))
    expect(await searchPeople('ami', 5)).toHaveLength(5)
    expect(m.userFindMany.mock.calls[0]![0].take).toBe(15)
  })
})
