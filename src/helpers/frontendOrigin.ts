import { env } from '../config/env.js'

/**
 * First origin when `FRONTEND_URL` is comma-separated (e.g. multiple dev servers or env lines merged).
 * Use for CORS-related defaults and fallbacks.
 */
export function getPrimaryFrontendOrigin(): string {
  return env.FRONTEND_URL.split(',')[0]?.trim().replace(/\/$/, '') || 'http://localhost:3000'
}

/**
 * Canonical parse of `FRONTEND_URL` — the single definition of "which browser
 * origins does this deployment trust".
 *
 * Trailing slashes are stripped because a browser `Origin` header never carries
 * one, so `https://app.example.com/` pasted into the env would silently match
 * nothing. Three separate parsers of this variable used to exist and only two
 * did that, the odd one out being the copy driving CORS.
 *
 * Consumed by: CORS allow-list (`app.ts`), push delivery eligibility
 * (`pushOrigin.ts`), and email link base resolution below.
 */
export function allowedFrontendOrigins(): string[] {
  return env.FRONTEND_URL.split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

/**
 * Base URL for links inside emails and Supabase `redirectTo` / `emailRedirectTo` (must be one canonical origin).
 *
 * Precedence:
 * 1. `EMAIL_PUBLIC_BASE_URL` when set (recommended in production).
 * 2. `requestOrigin` when it matches an allowed `FRONTEND_URL` origin (browser `Origin` / `Referer`).
 * 3. First origin in `FRONTEND_URL`.
 */
export function resolvePublicWebBaseForEmailLinks(opts?: { requestOrigin?: string | null }): string {
  const explicit = env.EMAIL_PUBLIC_BASE_URL?.trim()
  if (explicit) return explicit.replace(/\/$/, '')

  const req = opts?.requestOrigin?.trim().replace(/\/$/, '')
  if (req) {
    const allowed = allowedFrontendOrigins()
    if (allowed.includes(req)) return req
  }

  return getPrimaryFrontendOrigin()
}

/** Prefer `Origin`; else derive from `Referer` (some clients omit Origin on same-site POST). */
export function browserOriginFromRequestHeaders(header: (name: string) => string | undefined): string | undefined {
  const origin = header('Origin')?.trim()
  if (origin) return origin
  const ref = header('Referer')?.trim()
  if (!ref) return undefined
  try {
    return new URL(ref).origin
  } catch {
    return undefined
  }
}
