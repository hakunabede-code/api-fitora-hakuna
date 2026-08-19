import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * `FRONTEND_URL` decides two security-relevant things: which browser origins
 * CORS accepts, and which stored push subscriptions are still eligible for
 * delivery. It used to be parsed in three places and only two of them stripped
 * trailing slashes — the odd one out being the copy driving CORS, where a
 * pasted `https://app.example.com/` would have matched nothing and blocked
 * every request from that origin.
 */

const envMock = { FRONTEND_URL: '', EMAIL_PUBLIC_BASE_URL: '' }

vi.mock('../config/env.js', () => ({
  get env() {
    return envMock
  },
}))

const { allowedFrontendOrigins, getPrimaryFrontendOrigin, resolvePublicWebBaseForEmailLinks } =
  await import('./frontendOrigin.js')

beforeEach(() => {
  envMock.FRONTEND_URL = ''
  envMock.EMAIL_PUBLIC_BASE_URL = ''
})

describe('allowedFrontendOrigins', () => {
  it('splits a comma-separated list', () => {
    envMock.FRONTEND_URL = 'https://a.example.com,https://b.example.com'
    expect(allowedFrontendOrigins()).toEqual(['https://a.example.com', 'https://b.example.com'])
  })

  /** The regression this exists for. */
  it('strips trailing slashes, which a browser Origin header never has', () => {
    envMock.FRONTEND_URL = 'https://admin-fitora.vercel.app/'
    expect(allowedFrontendOrigins()).toEqual(['https://admin-fitora.vercel.app'])
  })

  it('strips repeated trailing slashes', () => {
    envMock.FRONTEND_URL = 'https://a.example.com///'
    expect(allowedFrontendOrigins()).toEqual(['https://a.example.com'])
  })

  it('tolerates whitespace around entries', () => {
    envMock.FRONTEND_URL = ' https://a.example.com , https://b.example.com/ '
    expect(allowedFrontendOrigins()).toEqual(['https://a.example.com', 'https://b.example.com'])
  })

  it('drops empty entries from a trailing or doubled comma', () => {
    envMock.FRONTEND_URL = 'https://a.example.com,,https://b.example.com,'
    expect(allowedFrontendOrigins()).toEqual(['https://a.example.com', 'https://b.example.com'])
  })

  it('returns an empty list when unset', () => {
    envMock.FRONTEND_URL = ''
    expect(allowedFrontendOrigins()).toEqual([])
  })

  it('covers every origin this deployment actually serves', () => {
    envMock.FRONTEND_URL =
      'https://dev-client-fitora.vercel.app,https://uatfitora.vercel.app,http://localhost:3000,https://admin-fitora.vercel.app'
    const origins = allowedFrontendOrigins()
    // Admin is a separate Vercel project; omitting it blocks the whole backoffice.
    expect(origins).toContain('https://admin-fitora.vercel.app')
    expect(origins).toHaveLength(4)
  })
})

describe('getPrimaryFrontendOrigin', () => {
  it('takes the first entry', () => {
    envMock.FRONTEND_URL = 'https://a.example.com,https://b.example.com'
    expect(getPrimaryFrontendOrigin()).toBe('https://a.example.com')
  })

  it('normalises the first entry too', () => {
    envMock.FRONTEND_URL = 'https://a.example.com/,https://b.example.com'
    expect(getPrimaryFrontendOrigin()).toBe('https://a.example.com')
  })

  it('falls back to localhost when unset', () => {
    expect(getPrimaryFrontendOrigin()).toBe('http://localhost:3000')
  })
})

describe('resolvePublicWebBaseForEmailLinks', () => {
  it('prefers an explicit EMAIL_PUBLIC_BASE_URL', () => {
    envMock.FRONTEND_URL = 'https://a.example.com'
    envMock.EMAIL_PUBLIC_BASE_URL = 'https://fitora.app/'
    expect(resolvePublicWebBaseForEmailLinks()).toBe('https://fitora.app')
  })

  it('echoes the request origin when it is allow-listed', () => {
    envMock.FRONTEND_URL = 'https://a.example.com,https://b.example.com'
    expect(resolvePublicWebBaseForEmailLinks({ requestOrigin: 'https://b.example.com' })).toBe(
      'https://b.example.com',
    )
  })

  it('matches an allow-listed origin even if the request carries a trailing slash', () => {
    envMock.FRONTEND_URL = 'https://a.example.com,https://b.example.com'
    expect(resolvePublicWebBaseForEmailLinks({ requestOrigin: 'https://b.example.com/' })).toBe(
      'https://b.example.com',
    )
  })

  /** An attacker-supplied Origin must never end up inside a password-reset link. */
  it('ignores an origin that is not allow-listed', () => {
    envMock.FRONTEND_URL = 'https://a.example.com'
    expect(resolvePublicWebBaseForEmailLinks({ requestOrigin: 'https://evil.example.com' })).toBe(
      'https://a.example.com',
    )
  })
})
