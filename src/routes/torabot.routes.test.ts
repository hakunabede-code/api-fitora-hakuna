import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'

/** The real Torabot routes and validation, with the service mocked: what reaches it, and what comes back. */

const chat = vi.fn()
const listMessages = vi.fn()
const clearMessages = vi.fn()

vi.mock('../redis/accessTokenBlacklist.js', () => ({ isAccessTokenBlacklisted: async () => false }))
vi.mock('../redis/authTokenCache.js', () => ({
  resolveAuthUserForToken: async () => ({ id: 'runner-id', email: 'r@fitora.test', email_confirmed_at: 'now', user_metadata: {} }),
}))
vi.mock('../services/auth/bootstrap.js', () => ({
  ensureDbUser: async () => ({ type: 'ATHLETE', status: 'ACTIVE', deletedAt: null, username: 'runner', name: null }),
}))
vi.mock('../services/auth/username.js', () => ({ deriveUsernameFromIdentity: () => 'runner' }))
vi.mock('../middleware/rateLimit.middleware.js', () => ({
  torabotRateLimit: async (_c: unknown, next: () => Promise<void>) => next(),
}))
vi.mock('../services/torabot.service.js', () => ({
  chat: (...a: unknown[]) => chat(...a),
  listMessages: (...a: unknown[]) => listMessages(...a),
  clearMessages: (...a: unknown[]) => clearMessages(...a),
}))

const { default: torabotRoutes } = await import('./torabot.routes.js')
const { errorHandler } = await import('../middleware/errorHandler.middleware.js')
const { AppError } = await import('../errors/AppError.js')

const app = new Hono<AppEnv>()
app.onError(errorHandler)
app.route('/api/v1/torabot', torabotRoutes)

const call = (path: string, init: RequestInit = {}) =>
  app.request(`/api/v1/torabot${path}`, {
    ...init,
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
  })
const ask = (body: object) => call('/chat', { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => {
  vi.clearAllMocks()
  chat.mockResolvedValue({ question: { id: 'q' }, reply: { id: 'a' } })
  listMessages.mockResolvedValue({ items: [], hasMore: false })
  clearMessages.mockResolvedValue({ deleted: 4 })
})

describe('POST /torabot/chat', () => {
  it("passes the trimmed question and the app's language", async () => {
    const res = await ask({ message: '  How far this week?  ', locale: 'ms' })
    expect(res.status).toBe(200)
    expect(chat).toHaveBeenCalledWith('runner-id', 'How far this week?', 'ms')
    expect(((await res.json()) as { data: unknown }).data).toEqual({ question: { id: 'q' }, reply: { id: 'a' } })
  })

  it('refuses an empty question, one over 2,000 characters, or another language', async () => {
    expect((await ask({ message: '   ' })).status).toBe(422)
    expect((await ask({ message: 'a'.repeat(2001) })).status).toBe(422)
    expect((await ask({ message: 'hi', locale: 'fr' })).status).toBe(422)
    expect((await ask({ message: 'a'.repeat(2000) })).status).toBe(200)
    expect(chat).toHaveBeenCalledTimes(1)
  })

  it("returns Torabot's own error code when Gemini is busy", async () => {
    chat.mockRejectedValue(new AppError('Torabot is busy, try again in a minute', 503, 'TORABOT_BUSY_503'))
    const res = await ask({ message: 'hi' })
    expect(res.status).toBe(503)
    expect(((await res.json()) as { errorCode: string }).errorCode).toBe('TORABOT_BUSY_503')
  })
})

describe('GET /torabot/messages', () => {
  it('loads 30 by default, and pages back from a message', async () => {
    await call('/messages')
    expect(listMessages).toHaveBeenLastCalledWith('runner-id', { limit: 30 })
    await call('/messages?before=abc&limit=10')
    expect(listMessages).toHaveBeenLastCalledWith('runner-id', { before: 'abc', limit: 10 })
  })

  it('caps a page at 50', async () => {
    expect((await call('/messages?limit=51')).status).toBe(422)
  })
})

describe('DELETE /torabot/messages', () => {
  it("clears the person's own conversation", async () => {
    const res = await call('/messages', { method: 'DELETE' })
    expect(res.status).toBe(200)
    expect(clearMessages).toHaveBeenCalledWith('runner-id')
  })
})
