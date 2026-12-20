import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'

/** The real `/me` routes and validation with the estimate itself mocked. */

const estimateFood = vi.fn()
const limited = vi.fn()

vi.mock('../redis/accessTokenBlacklist.js', () => ({ isAccessTokenBlacklisted: async () => false }))
vi.mock('../redis/authTokenCache.js', () => ({
  resolveAuthUserForToken: async () => ({ id: 'runner-id', email: 'r@fitora.test', email_confirmed_at: 'now', user_metadata: {} }),
}))
vi.mock('../services/auth/bootstrap.js', () => ({
  ensureDbUser: async () => ({ type: 'ATHLETE', status: 'ACTIVE', deletedAt: null, username: 'runner', name: null }),
}))
vi.mock('../services/auth/username.js', () => ({ deriveUsernameFromIdentity: () => 'runner' }))
vi.mock('../middleware/rateLimit.middleware.js', async (original) => ({
  ...(await original<object>()),
  foodEstimateRateLimit: async (_c: unknown, next: () => Promise<void>) => {
    limited()
    await next()
  },
}))
vi.mock('../services/food-estimate.service.js', () => ({ estimateFood: (...a: unknown[]) => estimateFood(...a) }))

const { default: meRoutes } = await import('./me.routes.js')
const { errorHandler } = await import('../middleware/errorHandler.middleware.js')
const { AppError } = await import('../errors/AppError.js')

const app = new Hono<AppEnv>()
app.onError(errorHandler)
app.route('/api/v1/me', meRoutes)

const ask = (body: object, headers: Record<string, string> = { Authorization: 'Bearer token' }) =>
  app.request('/api/v1/me/nutrition-diary/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

const ESTIMATE = { servingLabel: '1 bungkus', kcal: 450, protein: 13, carbs: 55, fat: 19 }

beforeEach(() => {
  vi.clearAllMocks()
  estimateFood.mockResolvedValue(ESTIMATE)
})

describe('POST /me/nutrition-diary/estimate', () => {
  it('returns the estimate, and counts against its limit', async () => {
    const res = await ask({ name: ' Nasi lemak ', locale: 'ms' })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: unknown }).data).toEqual(ESTIMATE)
    expect(estimateFood).toHaveBeenCalledWith({ name: 'Nasi lemak', locale: 'ms' })
    expect(limited).toHaveBeenCalledOnce()
  })

  it('needs an account and a food name of a sane length', async () => {
    expect((await ask({ name: 'nasi' }, {})).status).toBe(401)
    expect((await ask({ name: '  ' })).status).toBe(422)
    expect((await ask({ name: 'a'.repeat(101) })).status).toBe(422)
    expect(estimateFood).not.toHaveBeenCalled()
  })

  it('passes on why there is none', async () => {
    estimateFood.mockRejectedValue(new AppError('This does not look like a food', 422, 'FOOD_NOT_RECOGNISED_422'))
    const res = await ask({ name: 'kerusi' })
    expect(res.status).toBe(422)
    expect(((await res.json()) as { errorCode: string }).errorCode).toBe('FOOD_NOT_RECOGNISED_422')
  })
})
