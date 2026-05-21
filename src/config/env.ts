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
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(10),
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
  PRISMA_LOG_QUERIES: z.preprocess((v) => v === 'true' || v === '1', z.boolean()).default(false),
})

const result = envSchema.safeParse(process.env)
if (!result.success) {
  logger.error({ issues: result.error.issues }, 'Invalid environment configuration')
  process.exit(1)
}

export const env = result.data
