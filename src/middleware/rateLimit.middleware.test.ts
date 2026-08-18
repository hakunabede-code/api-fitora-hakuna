import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * Guards the Redis-outage posture of the rate limiter.
 *
 * Credential-guessing routes (login, register, password reset, verification)
 * must fail CLOSED: if Redis is unreachable, failing open turns a cache blip
 * into an unlimited brute-force window.
 *
 * Session-continuity routes (`/auth/refresh`, `/auth/oauth-session`) and
 * ordinary API traffic must keep failing OPEN — rejecting those during a Redis
 * outage would sign every active user out.
 */

const limitMock = vi.fn()

const fakeLimiter = { limit: (...args: unknown[]) => limitMock(...args) }

vi.mock('../config/ratelimit.js', () => ({
  authLimiter: fakeLimiter,
  loginHintLimiter: fakeLimiter,
  apiLimiter: fakeLimiter,
  torabotLimiter: fakeLimiter,
}))

vi.mock('../config/logger.js', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

const { authRateLimit, credentialsRateLimit, apiRateLimit } = await import(
  './rateLimit.middleware.js'
)

type Handler = (c: unknown, next: () => Promise<void>) => Promise<Response | void>

function makeContext() {
  const headers: Record<string, string> = {}
  return {
    req: {
      header: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.9' : undefined),
      path: '/api/v1/auth/login',
    },
    header: (k: string, v: string) => {
      headers[k] = v
    },
    get: () => undefined,
    json: (body: unknown, status: number) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  }
}

async function run(mw: unknown) {
  const next = vi.fn(async () => {})
  const res = await (mw as Handler)(makeContext(), next)
  return { res, nextCalled: next.mock.calls.length > 0 }
}

beforeEach(() => {
  limitMock.mockReset()
})

describe('rate limiter — Redis reachable', () => {
  it('allows the request when under the limit', async () => {
    limitMock.mockResolvedValue({
      success: true,
      limit: 10,
      remaining: 9,
      reset: Date.now() + 1000,
      pending: Promise.resolve(),
    })

    const { res, nextCalled } = await run(credentialsRateLimit)
    expect(nextCalled).toBe(true)
    expect(res).toBeUndefined()
  })

  it('returns 429 when over the limit', async () => {
    limitMock.mockResolvedValue({
      success: false,
      limit: 10,
      remaining: 0,
      reset: Date.now() + 1000,
      pending: Promise.resolve(),
    })

    const { res, nextCalled } = await run(credentialsRateLimit)
    expect(nextCalled).toBe(false)
    expect((res as Response).status).toBe(429)
    await expect((res as Response).json()).resolves.toMatchObject({
      errorCode: 'RATE_LIMIT_429',
    })
  })
})

describe('rate limiter — Redis unreachable', () => {
  beforeEach(() => {
    limitMock.mockRejectedValue(new Error('ECONNREFUSED upstash'))
  })

  it('credential routes fail CLOSED with 503', async () => {
    const { res, nextCalled } = await run(credentialsRateLimit)
    expect(nextCalled).toBe(false)
    expect((res as Response).status).toBe(503)
    await expect((res as Response).json()).resolves.toMatchObject({
      errorCode: 'RATE_LIMIT_UNAVAILABLE_503',
    })
  })

  it('refresh / oauth-session routes still fail OPEN', async () => {
    const { res, nextCalled } = await run(authRateLimit)
    expect(nextCalled).toBe(true)
    expect(res).toBeUndefined()
  })

  it('general API traffic still fails OPEN', async () => {
    const { res, nextCalled } = await run(apiRateLimit)
    expect(nextCalled).toBe(true)
    expect(res).toBeUndefined()
  })
})
