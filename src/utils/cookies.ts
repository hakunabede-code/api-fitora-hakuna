import type { Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { env } from '../config/env.js'

export const REFRESH_TOKEN_COOKIE = 'fp_sb_refresh' as const

const LEGACY_REFRESH_COOKIE = 'refreshToken'

const COOKIE_V2_PREFIX = 'v2.'

const isSecure = env.NODE_ENV === 'production'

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
  deleteCookie(c, LEGACY_REFRESH_COOKIE, { path: '/', secure: isSecure, httpOnly: true })

  if (!token) {
    deleteCookie(c, REFRESH_TOKEN_COOKIE, { path: '/', secure: isSecure, httpOnly: true })
    return
  }
  setCookie(c, REFRESH_TOKEN_COOKIE, encodeRefreshForCookie(token), {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'Strict',
    maxAge: 7 * 24 * 60 * 60,
    path: '/',
  })
}

export const clearRefreshCookie = (c: Context): void => {
  deleteCookie(c, REFRESH_TOKEN_COOKIE, { path: '/', secure: isSecure, httpOnly: true })
  deleteCookie(c, LEGACY_REFRESH_COOKIE, { path: '/', secure: isSecure, httpOnly: true })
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
