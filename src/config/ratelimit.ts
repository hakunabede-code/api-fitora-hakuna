import { Ratelimit, type Duration } from '@upstash/ratelimit'
import { redis } from './redis.js'
import { env } from './env.js'

/**
 * Convert milliseconds to Upstash duration string
 * Example: 900000ms → "900 s"
 */
const toWindow = (ms: number): Duration =>
  `${Math.max(1, Math.floor(ms / 1000))} s` as Duration

/**
 * Credential attempts (login, signup, password reset, verification) keyed per
 * IP + email: one account cannot be guessed at, yet many people behind one
 * shared IP each get their own budget.
 */
export const authLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(
    env.RATE_LIMIT_AUTH_MAX,          // max attempts
    toWindow(env.RATE_LIMIT_AUTH_WINDOW_MS) // per window
  ),
  prefix: 'rl:auth', // Redis key: rl:auth:<identifier>
})

/**
 * Coarse per-IP cap on credential routes, across every email. Pairs with
 * `authLimiter` (keyed per IP + email) — see `credentialsRateLimit`.
 */
export const authIpLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(env.RATE_LIMIT_AUTH_IP_MAX, toWindow(env.RATE_LIMIT_AUTH_WINDOW_MS)),
  prefix: 'rl:auth-ip',
})

/**
 * Session continuity (`/auth/refresh`, `/auth/oauth-session`). Its own bucket:
 * these run on every app open, and sharing the login budget used to lock whole
 * offices out (and sign people out) after a few page loads.
 */
export const sessionLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(env.RATE_LIMIT_SESSION_MAX, toWindow(env.RATE_LIMIT_AUTH_WINDOW_MS)),
  prefix: 'rl:session',
})

/**
 * Limits "add new sign in method" prompt checks
 * Prevents email enumeration (checking if email exists)
 * Example: max 5 checks per 10 minutes per IP
 */
export const loginHintLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(
    env.RATE_LIMIT_LOGIN_HINT_MAX,
    toWindow(env.RATE_LIMIT_LOGIN_HINT_WINDOW_MS)
  ),
  prefix: 'rl:login-hint', // Redis key: rl:login-hint:<identifier>
})

/**
 * Limits general API requests
 * Prevents API abuse and scraping. Counted per signed-in user, or per IP for
 * guests — see `apiRateLimit`.
 */
export const apiLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(
    env.RATE_LIMIT_API_MAX,
    toWindow(env.RATE_LIMIT_API_WINDOW_MS)
  ),
  prefix: 'rl:api', // Redis key: rl:api:<identifier>
})

/**
 * Per-user rate limit for the Torabot / Gemini path.
 *
 * Rationale: Gemini calls cost money and share a single Google project quota.
 * Global IP-keyed limits do not protect against a single authenticated user
 * spamming the endpoint from multiple IPs, and free-tier Gemini caps out
 * quickly. Keyed on `userId` in the middleware.
 */
export const torabotLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(
    env.RATE_LIMIT_TORABOT_MAX,
    toWindow(env.RATE_LIMIT_TORABOT_WINDOW_MS),
  ),
  prefix: 'rl:torabot',
})