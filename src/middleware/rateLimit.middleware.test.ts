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
/** Records which bucket (prefix) each call went to, and with which key. */
const calls: { bucket: string; key: string }[] = []

const fake = (bucket: string) => ({
  limit: (key: string) => {
    calls.push({ bucket, key })
    return limitMock(key)
  },
})

vi.mock('../config/ratelimit.js', () => ({
  authLimiter: fake('auth'),
  authIpLimiter: fake('auth-ip'),
  sessionLimiter: fake('session'),
  loginHintLimiter: fake('login-hint'),
  apiLimiter: fake('api'),
  torabotLimiter: fake('torabot'),
}))

vi.mock('../config/logger.js', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

/** Tokens Supabase has already confirmed, as the caches would hold them. */
const knownTokens: Record<string, string> = {}
vi.mock('../redis/authTokenCache.js', () => ({
  cachedAuthUserForToken: async (token: string) => (knownTokens[token] ? { id: knownTokens[token] } : null),
}))

const { authRateLimit, credentialsRateLimit, apiRateLimit } = await import(
  './rateLimit.middleware.js'
)

type Handler = (c: unknown, next: () => Promise<void>) => Promise<Response | void>

function makeContext(opts: { email?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = {}
  const reqHeaders: Record<string, string> = { 'x-forwarded-for': '203.0.113.9', ...opts.headers }
  return {
    req: {
      header: (name: string) => reqHeaders[name],
      json: async () => (opts.email ? { email: opts.email } : {}),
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

async function run(mw: unknown, opts?: Parameters<typeof makeContext>[0]) {
  const next = vi.fn(async () => {})
  const res = await (mw as Handler)(makeContext(opts), next)
  return { res, nextCalled: next.mock.calls.length > 0 }
}

const ok = { success: true, limit: 10, remaining: 9, reset: Date.now() + 1000, pending: Promise.resolve() }

beforeEach(() => {
  limitMock.mockReset()
  calls.length = 0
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

describe('bucket separation', () => {
  beforeEach(() => limitMock.mockResolvedValue(ok))

  it('session refresh never touches the credential budget', async () => {
    await run(authRateLimit)
    expect(calls.map((c) => c.bucket)).toEqual(['session'])
  })

  it('credential routes check the wide per-IP cap, then per IP + email', async () => {
    await run(credentialsRateLimit, { email: 'Runner@Example.com' })
    expect(calls.map((c) => c.bucket)).toEqual(['auth-ip', 'auth'])
    expect(calls[0]!.key).toBe('203.0.113.9')
    expect(calls[1]!.key).toMatch(/^203\.0\.113\.9:[0-9a-f]{24}$/)
    expect(calls[1]!.key).not.toContain('example')
  })

  it('two people behind one IP get separate per-account budgets', async () => {
    await run(credentialsRateLimit, { email: 'a@fitora.test' })
    await run(credentialsRateLimit, { email: 'b@fitora.test' })
    const accountKeys = calls.filter((c) => c.bucket === 'auth').map((c) => c.key)
    expect(new Set(accountKeys).size).toBe(2)
  })

  it('the same email is one budget regardless of case', async () => {
    await run(credentialsRateLimit, { email: 'A@Fitora.test' })
    await run(credentialsRateLimit, { email: 'a@fitora.test ' })
    const accountKeys = calls.filter((c) => c.bucket === 'auth').map((c) => c.key)
    expect(new Set(accountKeys).size).toBe(1)
  })

  it('stops at the per-IP cap without consuming the per-account budget', async () => {
    limitMock.mockResolvedValueOnce({ ...ok, success: false, remaining: 0 })
    const { res, nextCalled } = await run(credentialsRateLimit, { email: 'a@fitora.test' })
    expect(nextCalled).toBe(false)
    expect((res as Response).status).toBe(429)
    expect(calls.map((c) => c.bucket)).toEqual(['auth-ip'])
  })

  describe('ordinary traffic from one shared IP', () => {
    const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } })
    beforeEach(() => Object.assign(knownTokens, { 'token-a': 'user-a', 'token-a2': 'user-a', 'token-b': 'user-b' }))

    it('counts each signed-in person on their own', async () => {
      await run(apiRateLimit, bearer('token-a'))
      await run(apiRateLimit, bearer('token-b'))
      expect(calls.map((c) => c.key)).toEqual(['user:user-a', 'user:user-b'])
    })

    it('keeps one count for a person across their devices', async () => {
      await run(apiRateLimit, bearer('token-a'))
      await run(apiRateLimit, bearer('token-a2'))
      expect(new Set(calls.map((c) => c.key)).size).toBe(1)
    })

    it('counts guests by IP', async () => {
      await run(apiRateLimit)
      expect(calls[0]!.key).toBe('203.0.113.9')
    })

    it('gives a made-up token no budget of its own', async () => {
      await run(apiRateLimit, bearer('made-up-1'))
      await run(apiRateLimit, bearer('made-up-2'))
      expect(calls.map((c) => c.key)).toEqual(['203.0.113.9', '203.0.113.9'])
    })
  })

  it("prefers Cloudflare's client IP over a spoofable X-Forwarded-For", async () => {
    await run(authRateLimit, { headers: { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '1.2.3.4' } })
    expect(calls[0]!.key).toBe('198.51.100.7')
  })
})
