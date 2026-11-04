import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'

const ensureDbUser = vi.fn()

vi.mock('../redis/accessTokenBlacklist.js', () => ({ isAccessTokenBlacklisted: async () => false }))
vi.mock('../redis/authTokenCache.js', () => ({
  resolveAuthUserForToken: async () => ({ id: 'u1', email: 'a@fitora.test', email_confirmed_at: 'now', user_metadata: {} }),
}))
vi.mock('../services/auth/bootstrap.js', () => ({ ensureDbUser: (...args: unknown[]) => ensureDbUser(...args) }))
vi.mock('../services/auth/username.js', () => ({ deriveUsernameFromIdentity: () => 'someone' }))

const { authenticate } = await import('./auth.middleware.js')

const app = new Hono<AppEnv>()
app.onError((err, c) => c.json({ errorCode: (err as { errorCode?: string }).errorCode }, 403))
app.all('/api/v1/*', authenticate, (c) => c.json({ ok: true }))

const tokenWith = (aal: 'aal1' | 'aal2') => `h.${Buffer.from(JSON.stringify({ aal })).toString('base64url')}.s`

const statusFor = async (type: string, path: string, aal: 'aal1' | 'aal2' = 'aal2', method = 'GET') => {
  ensureDbUser.mockResolvedValue({ type, status: 'ACTIVE', deletedAt: null, username: 'someone', name: null })
  const res = await app.request(`/api/v1${path}`, { method, headers: { Authorization: `Bearer ${tokenWith(aal)}` } })
  return res.status
}

beforeEach(() => ensureDbUser.mockReset())

describe('admin accounts and the member app', () => {
  const adminTypes = ['ADMIN', 'SUPER_ADMIN']

  it.each(['/admin/posts', '/admin/users/1', '/auth/me', '/auth/logout', '/stats', '/enums'])(
    'lets admins reach what the admin site uses: %s',
    async (path) => {
      for (const type of adminTypes) expect(await statusFor(type, path)).toBe(200)
    },
  )

  it.each(['/me/dashboard', '/posts', '/activities/1', '/leaderboard', '/messages/rooms', '/some-future-route'])(
    'blocks admins from the app, including routes added later: %s',
    async (path) => {
      for (const type of adminTypes) expect(await statusFor(type, path)).toBe(403)
    },
  )

  it.each(['/administrator', '/auth-extra', '/statsheet'])('does not match on a prefix alone: %s', async (path) => {
    expect(await statusFor('ADMIN', path)).toBe(403)
  })

  it('names the reason so the app can explain it', async () => {
    ensureDbUser.mockResolvedValue({ type: 'ADMIN', status: 'ACTIVE', deletedAt: null, username: 'a', name: null })
    const res = await app.request('/api/v1/posts', { headers: { Authorization: `Bearer ${tokenWith('aal2')}` } })
    expect(await res.json()).toEqual({ errorCode: 'ADMIN_ACCOUNT_APP_FORBIDDEN_403' })
  })

  it.each(['ATHLETE', 'TRAINER'])('leaves %s accounts alone', async (type) => {
    expect(await statusFor(type, '/me/dashboard')).toBe(200)
    expect(await statusFor(type, '/posts')).toBe(200)
  })
})

describe('staff need 2FA', () => {
  it.each(['/admin/posts', '/admin/users', '/stats', '/enums'])('%s is closed until they pass it', async (path) => {
    for (const type of ['ADMIN', 'SUPER_ADMIN']) expect(await statusFor(type, path, 'aal1')).toBe(403)
  })

  it('says why, so the admin site can send them to the code screen', async () => {
    ensureDbUser.mockResolvedValue({ type: 'ADMIN', status: 'ACTIVE', deletedAt: null, username: 'a', name: null })
    const res = await app.request('/api/v1/admin/posts', { headers: { Authorization: `Bearer ${tokenWith('aal1')}` } })
    expect(await res.json()).toEqual({ errorCode: 'MFA_REQUIRED_403' })
  })

  it.each([
    ['GET', '/auth/me'],
    ['POST', '/auth/logout'],
    ['GET', '/auth/mfa/status'],
    ['POST', '/auth/mfa/enroll'],
    ['POST', '/auth/mfa/verify'],
  ])('%s %s stays open: they need it to get through', async (method, path) => {
    expect(await statusFor('ADMIN', path, 'aal1', method)).toBe(200)
  })

  it.each([
    ['PATCH', '/auth/me'],
    ['PATCH', '/auth/me/password'],
    ['PATCH', '/auth/me/profile'],
    ['POST', '/auth/mfa-extra'],
  ])('a stolen password alone cannot %s %s', async (method, path) => {
    expect(await statusFor('ADMIN', path, 'aal1', method)).toBe(403)
  })

  it.each(['ATHLETE', 'TRAINER'])('%s accounts are not affected', async (type) => {
    expect(await statusFor(type, '/me/dashboard', 'aal1')).toBe(200)
    expect(await statusFor(type, '/auth/me/password', 'aal1', 'PATCH')).toBe(200)
  })

  it('a forged or unreadable token does not count as passed', async () => {
    ensureDbUser.mockResolvedValue({ type: 'ADMIN', status: 'ACTIVE', deletedAt: null, username: 'a', name: null })
    const res = await app.request('/api/v1/admin/posts', { headers: { Authorization: 'Bearer not-a-jwt' } })
    expect(res.status).toBe(403)
  })
})
