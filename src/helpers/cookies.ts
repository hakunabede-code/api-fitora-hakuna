import type { Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { env } from '../config/env.js'

const refreshCookieMaxAgeSec = env.REFRESH_COOKIE_MAX_AGE_SEC

export const REFRESH_TOKEN_COOKIE = 'fp_sb_refresh' as const

const LEGACY_REFRESH_COOKIE = 'refreshToken'

const COOKIE_V2_PREFIX = 'v2.'

const isSecure = env.NODE_ENV === 'production'

/** Cross-origin SPA (Vercel / localhost) calling the API must use SameSite=None + Secure; Strict blocks credentialed fetch. */
function refreshCookieAttributes(): {
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'Lax' | 'None'
  maxAge?: number
} {
  return {
    path: '/',
    httpOnly: true,
    secure: isSecure,
    sameSite: isSecure ? 'None' : 'Lax',
  }
}

function encodeRefreshForCookie(token: string): string {
  return `${COOKIE_V2_PREFIX}${Buffer.from(token, 'utf8').toString('base64url')}`
}

function decodeStoredRefreshToken(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  if (t.startsWith(COOKIE_V2_PREFIX)) {
    try {
      return Buffer.from(t.slice(COOKIE_V2_PREFIX.length), 'base64url').toString('utf8')
    } catch {
      return ''
    }
  }
  return t
}

export const setRefreshCookie = (c: Context, token: string): void => {
  const base = refreshCookieAttributes()
  deleteCookie(c, LEGACY_REFRESH_COOKIE, base)

  if (!token) {
    deleteCookie(c, REFRESH_TOKEN_COOKIE, base)
    return
  }
  setCookie(c, REFRESH_TOKEN_COOKIE, encodeRefreshForCookie(token), {
    ...base,
    maxAge: refreshCookieMaxAgeSec,
  })
}

export const clearRefreshCookie = (c: Context): void => {
  const base = refreshCookieAttributes()
  deleteCookie(c, REFRESH_TOKEN_COOKIE, base)
  deleteCookie(c, LEGACY_REFRESH_COOKIE, base)
}

export function readRefreshTokenFromRequest(c: Context): string {
  const fromCookie = getCookie(c, REFRESH_TOKEN_COOKIE) ?? getCookie(c, LEGACY_REFRESH_COOKIE)
  if (typeof fromCookie === 'string' && fromCookie.trim()) {
    return decodeStoredRefreshToken(fromCookie)
  }
  return ''
}

export async function readRefreshTokenFromRequestOrBody(c: Context): Promise<string> {
  const fromCookie = readRefreshTokenFromRequest(c)
  if (fromCookie) return fromCookie
  try {
    const body = await c.req.json<{ refreshToken?: string }>().catch((): { refreshToken?: string } => ({}))
    return typeof body?.refreshToken === 'string' ? body.refreshToken.trim() : ''
  } catch {
    return ''
  }
}
