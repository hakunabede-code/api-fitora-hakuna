import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'

/** What a guest can read: no session needed, cacheable, and nothing about a viewer. */

const getPublicLeaderboard = vi.fn()
const listPublicSuggestions = vi.fn()
const searchPeople = vi.fn()

vi.mock('../services/publicFeed.service.js', () => ({
  PUBLIC_FEED_MAX: 30,
  listPublicFeed: vi.fn(),
  getPublicPost: vi.fn(),
}))
vi.mock('../services/leaderboard.service.js', () => ({
  getPublicLeaderboard: (...a: unknown[]) => getPublicLeaderboard(...a),
}))
vi.mock('../services/follows.service.js', () => ({
  listPublicSuggestions: (...a: unknown[]) => listPublicSuggestions(...a),
  searchPeople: (...a: unknown[]) => searchPeople(...a),
}))

const { default: publicRoutes } = await import('./public.routes.js')
const { errorHandler } = await import('../middleware/errorHandler.middleware.js')

const app = new Hono<AppEnv>()
app.onError(errorHandler)
app.route('/api/v1/public', publicRoutes)

const board = { period: 'week', metric: 'distance', rangeStart: 'a', rangeEnd: 'b', top: [] }

beforeEach(() => {
  vi.clearAllMocks()
  getPublicLeaderboard.mockResolvedValue(board)
  listPublicSuggestions.mockResolvedValue([{ userId: 'u1', username: 'runner' }])
  searchPeople.mockResolvedValue([{ userId: 'u2', username: 'amirul' }])
})

describe('GET /public/leaderboard', () => {
  it('answers without a session, and browsers may reuse it', async () => {
    const res = await app.request('/api/v1/public/leaderboard')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toContain('public')
    expect(getPublicLeaderboard).toHaveBeenCalledWith('week', 'distance', 50)
  })

  it('passes the chosen period and metric', async () => {
    await app.request('/api/v1/public/leaderboard?period=month&metric=calories&limit=10')
    expect(getPublicLeaderboard).toHaveBeenCalledWith('month', 'calories', 10)
  })

  it('has no place for a viewer', async () => {
    const res = await app.request('/api/v1/public/leaderboard')
    const body = (await res.json()) as { data: object }
    expect(body.data).not.toHaveProperty('viewer')
  })

  it('refuses a period that does not exist', async () => {
    const res = await app.request('/api/v1/public/leaderboard?period=forever')
    expect(res.status).toBe(422)
    expect(getPublicLeaderboard).not.toHaveBeenCalled()
  })

  it('caps how much one request can ask for', async () => {
    const res = await app.request('/api/v1/public/leaderboard?limit=5000')
    expect(res.status).toBe(422)
  })
})

describe('GET /public/suggestions', () => {
  it('answers without a session, with a sensible default size', async () => {
    const res = await app.request('/api/v1/public/suggestions')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toContain('public')
    expect(listPublicSuggestions).toHaveBeenCalledWith(10)
  })

  it('caps how much one request can ask for', async () => {
    const res = await app.request('/api/v1/public/suggestions?limit=5000')
    expect(res.status).toBe(422)
    expect(listPublicSuggestions).not.toHaveBeenCalled()
  })
})

describe('GET /public/search', () => {
  it('searches people without a session, for no particular viewer', async () => {
    const res = await app.request('/api/v1/public/search?q=ami')
    expect(res.status).toBe(200)
    expect(searchPeople).toHaveBeenCalledWith('ami', 10)
    const body = (await res.json()) as { data: { username: string }[] }
    expect(body.data[0]!.username).toBe('amirul')
  })

  it.each([
    ['too short a term', 'q=a'],
    ['no term', ''],
    ['SQL wildcards', 'q=%25ami%25'],
    ['too many results', 'q=ami&limit=500'],
  ])('refuses %s', async (_label, query) => {
    const res = await app.request(`/api/v1/public/search?${query}`)
    expect(res.status).toBe(422)
    expect(searchPeople).not.toHaveBeenCalled()
  })

  it('accepts names with spaces, dots and apostrophes', async () => {
    const res = await app.request(`/api/v1/public/search?q=${encodeURIComponent("Nur 'Ain.")}`)
    expect(res.status).toBe(200)
  })
})
