import { z } from 'zod'
import 'dotenv/config'
import logger from './logger.js'

const envSchema = z.object({
  PORT: z.coerce.number({ message: 'PORT is required' }),
  NODE_ENV: z.enum(['development', 'production', 'test'], { message: 'NODE_ENV is required' }),
  APP_URL: z.string().min(1, 'APP_URL is required'),
  /** Product name — API root message, welcome JSON, OpenAPI title, emails can use related vars below. */
  APP_NAME: z.string().min(1).default('Fitora API'),
  /** Shown in API root `/`, `/api/v1/`, OpenAPI `info.version`. */
  API_VERSION: z.string().min(1).default('1.0.1'),
  FRONTEND_URL: z.string().min(1).optional().default('http://localhost:3000'),
  /**
   * Public web app URL for links in emails (password reset, security alerts). No trailing slash.
   * If unset, the API uses the request `Origin` when it matches an entry in `FRONTEND_URL`, else the first `FRONTEND_URL`.
   * Set in production (e.g. https://your-app.vercel.app) so emails never point at localhost.
   */
  EMAIL_PUBLIC_BASE_URL: z.string().optional().default(''),
  /**
   * httpOnly refresh cookie `max-age` (seconds). Rolling: each successful `/auth/refresh` resets it.
   * Default 7 days — align Supabase Auth refresh token lifetime to this or higher in the dashboard.
   */
  REFRESH_COOKIE_MAX_AGE_SEC: z.coerce.number().int().positive().default(7 * 24 * 60 * 60),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** Local dev: when set (and not on Render), overrides Prisma runtime URL — use direct db.*:5432 if pooler :6543 is blocked. */
  DATABASE_URL_DIRECT: z.string().optional().default(''),
  /** Optional — `prisma migrate` only; see `prisma.config.ts` (falls back to `DATABASE_URL`). */
  DIRECT_URL: z.string().optional().default(''),
  SUPABASE_URL: z.string().min(1, 'SUPABASE_URL is required'),
  SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY is required'),
  SUPABASE_SERVICE_KEY: z.string().min(1, 'SUPABASE_SERVICE_KEY is required'),
  /** Optional — security alert when password changes (https://resend.com) */
  RESEND_API_KEY: z.string().optional().default(''),
  FROM_EMAIL: z.string().optional().default(''),
  SUPPORT_EMAIL: z.string().optional().default(''),
  /** Shown in password-change emails (e.g. "Kuala Lumpur, MY") when set */
  SECURITY_EMAIL_LOCATION_HINT: z.string().optional().default(''),
  /** Footer / “team” line in password-change and password-reset emails */
  EMAIL_SECURITY_TEAM_NAME: z.string().min(1).default('Fitora Security Team'),
  /** Short brand in OTP verification email */
  EMAIL_OTP_BRAND_NAME: z.string().min(1).default('Fitora'),
  /** IANA timezone for security-email timestamps (e.g. Asia/Kuala_Lumpur) */
  APP_TIMEZONE: z.string().min(1).default('Asia/Kuala_Lumpur'),
  /** Human label next to time in emails (e.g. Malaysia time) */
  APP_TIMEZONE_LABEL: z.string().min(1).default('Malaysia time'),
  UPSTASH_REDIS_REST_URL: z.string().min(1, 'UPSTASH_REDIS_REST_URL is required'),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1, 'UPSTASH_REDIS_REST_TOKEN is required'),
  /** Attempts per (IP, email) on credential routes — what stops guessing one account's password. */
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(10),
  /** Attempts per IP across all emails on credential routes — stops spraying many accounts, but
   *  high enough that a whole office / campus / mobile-carrier NAT can sign in at once. */
  RATE_LIMIT_AUTH_IP_MAX: z.coerce.number().int().positive().default(100),
  /** Session refresh / OAuth bridge calls per IP. Every app open refreshes, so this is generous. */
  RATE_LIMIT_SESSION_MAX: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_AUTH_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
  RATE_LIMIT_LOGIN_HINT_MAX: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_LOGIN_HINT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
  RATE_LIMIT_API_MAX: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_API_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
  /** Web Push (VAPID). Leave empty to disable subscribe/send on this instance. */
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),
  /** mailto: or https: URI (e.g. mailto:support@example.com) */
  VAPID_SUBJECT: z.string().optional().default(''),
  /** HMAC-style pepper for email verification OTP hashes (falls back to SUPABASE_SERVICE_KEY if empty). */
  EMAIL_OTP_PEPPER: z.string().optional().default(''),
  EMAIL_OTP_TTL_SEC: z.coerce.number().int().positive().default(900),
  PASSWORD_RESET_TTL_SEC: z.coerce.number().int().positive().default(3600),
  /** New-account invite link. Longer than a reset: nobody is waiting for an email they did not ask for. */
  ACCOUNT_INVITE_TTL_SEC: z.coerce.number().int().positive().default(86400),
  REDIS_REFRESH_FP_TTL_SEC: z.coerce.number().int().positive().default(2_592_000),
  /** Cache window for Supabase signed URLs (keep below storage signed URL TTL). */
  REDIS_SIGNED_URL_CACHE_TTL_SEC: z.coerce.number().int().positive().default(3000),
  /** When JWT has no exp claim, blacklist TTL for revoked access tokens. */
  REDIS_ACCESS_BLACKLIST_FALLBACK_TTL_SEC: z.coerce.number().int().positive().default(900),
  /** Max multipart upload size (bytes). Default 10 MiB — keep in sync with frontend `MAX_FILE_SIZE` if you change this. */
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  /** Initial password pattern for auto-created student accounts: `{prefix}@{studentNumber}` */
  DEFAULT_STUDENT_PASSWORD_PREFIX: z.string().min(1).default('Fitora'),
  /**
   * Expose Swagger UI at GET /api/v1/docs (and /api/v1/docs/).
   * Default: off in production, on otherwise. Set API_DOCS_ENABLED=false to disable locally.
   */
  API_DOCS_ENABLED: z.preprocess(
    (v) => {
      if (v === undefined || v === '') {
        return process.env.NODE_ENV === 'production' ? false : true
      }
      if (v === 'false' || v === '0') return false
      return true
    },
    z.boolean(),
  ),
  /** Redis response cache TTLs (seconds). */
  CACHE_STATS_DASHBOARD_TTL_SEC: z.coerce.number().int().positive().default(45),
  CACHE_LEADERBOARD_TTL_SEC: z.coerce.number().int().positive().default(300),
  CACHE_WEEKLY_STATS_TTL_SEC: z.coerce.number().int().positive().default(120),
  CACHE_FEED_TTL_SEC: z.coerce.number().int().positive().default(60),
  CACHE_FOLLOW_SUGGESTIONS_TTL_SEC: z.coerce.number().int().positive().default(600),
  CACHE_EXPLORE_PEOPLE_TTL_SEC: z.coerce.number().int().positive().default(120),
  CACHE_PROFILE_TTL_SEC: z.coerce.number().int().positive().default(120),
  /** Short TTL cache for Supabase `getUser` per access token (cuts parallel auth storms). */
  AUTH_TOKEN_CACHE_TTL_SEC: z.coerce.number().int().positive().default(90),
  /** Increment to bust all `cache:api:v*` response keys without SCAN (deploy hook). */
  CACHE_API_VERSION: z.coerce.number().int().positive().default(1),
  /** Node `pg` pool max connections (align with Supabase pooler `connection_limit`). */
  PG_POOL_MAX: z.coerce.number().int().positive().optional(),
  /** Set OTEL_ENABLED=true and OTEL_EXPORTER_OTLP_ENDPOINT to export traces (e.g. Grafana Cloud, Jaeger). */
  OTEL_ENABLED: z.preprocess(
    (v) => v === 'true' || v === '1',
    z.boolean(),
  ).default(false),
  OTEL_SERVICE_NAME: z.string().min(1).default('api-fitora'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional().default(''),
  /** Log every SQL query to stdout (profiling / slow-query discovery). Avoid `true` in production under heavy load. */
  /** Staff must pass 2FA before any admin route. Only turn off to recover from a Supabase MFA outage. */
  REQUIRE_STAFF_MFA: z.preprocess((v) => v === undefined || v === 'true' || v === '1', z.boolean()),
  PRISMA_LOG_QUERIES: z.preprocess((v) => v === 'true' || v === '1', z.boolean()).default(false),
  /**
   * Feature flag — enable the (simulated) trainer payment endpoint.
   * Default `false`: `POST /trainer/me/payment` returns 501 until a real payment gateway is wired.
   * Never set to `true` in production until webhook-verified payments exist.
   */
  TRAINER_PAYMENTS_ENABLED: z.preprocess(
    (v) => v === 'true' || v === '1',
    z.boolean(),
  ).default(false),
  /** Google Gemini API key for Torabot. When empty, Torabot answers 503 TORABOT_UNAVAILABLE_503. */
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional().default(''),
  /** Fallback env name for the Gemini key (matches Google SDK examples). */
  GEMINI_API_KEY: z.string().optional().default(''),
  /** Gemini model id. Google retires model ids: check https://ai.google.dev/gemini-api/docs/models when replies fail with 404. */
  GEMINI_MODEL: z.string().min(1).default('gemini-3.1-flash-lite'),
  /**
   * Optional relay for Gemini calls, such as the frontend's `/api/gemini-relay` on Vercel. Gemini refuses some
   * datacenter IPs ("User location is not supported"), Render Singapore among them. When set, Torabot posts each
   * request there instead of calling Google directly. The key still lives only here and goes along per request.
   */
  TORABOT_RELAY_URL: z.string().optional().default(''),
  /** Shared secret the relay requires (`x-relay-secret`), so it is not an open proxy. */
  TORABOT_RELAY_SECRET: z.string().optional().default(''),
  /** Per-user Torabot / Gemini rate limit — protects Gemini spend. */
  RATE_LIMIT_TORABOT_MAX: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_TORABOT_WINDOW_MS: z.coerce.number().int().positive().default(60 * 60 * 1000),
  /** Shared secret for scheduled calls to `POST /jobs/*` (`x-job-secret`). Empty: the jobs routes answer 404. */
  JOBS_SECRET: z.string().optional().default(''),
})

const result = envSchema.safeParse(process.env)
if (!result.success) {
  logger.error({ issues: result.error.issues }, 'Invalid environment configuration')
  process.exit(1)
}

export const env = result.data

/**
 * Boot-time posture warnings. These are non-fatal — the app still starts — but
 * surface silent mis-configurations that are otherwise invisible until an
 * incident. Keep these strictly informational; anything security-critical must
 * go through the Zod schema and refuse to boot.
 */
if (env.NODE_ENV === 'production') {
  if (!env.EMAIL_OTP_PEPPER) {
    logger.warn(
      'EMAIL_OTP_PEPPER is not set — falling back to SUPABASE_SERVICE_KEY as the OTP hash pepper. ' +
        'Rotating the Supabase service key will invalidate all pending email verification OTPs. ' +
        'Set an explicit EMAIL_OTP_PEPPER (32+ random chars) in production.',
    )
  }
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY && !env.GEMINI_API_KEY) {
    logger.warn(
      'Gemini API key is not set (GOOGLE_GENERATIVE_AI_API_KEY / GEMINI_API_KEY empty) — ' +
        'Torabot will answer that it is unavailable.',
    )
  }
  if (env.TORABOT_RELAY_URL && !env.TORABOT_RELAY_SECRET) {
    logger.warn('TORABOT_RELAY_URL is set without TORABOT_RELAY_SECRET — the relay will refuse every Torabot request.')
  }
  if (env.TRAINER_PAYMENTS_ENABLED) {
    logger.warn(
      'TRAINER_PAYMENTS_ENABLED=true — trainer payment endpoint is LIVE. ' +
        'Confirm a real payment gateway webhook is wired before accepting production traffic.',
    )
  }
}
