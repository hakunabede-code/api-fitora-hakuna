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

const statusFor = async (type: string, path: string) => {
  ensureDbUser.mockResolvedValue({ type, status: 'ACTIVE', deletedAt: null, username: 'someone', name: null })
  const res = await app.request(`/api/v1${path}`, { headers: { Authorization: 'Bearer token' } })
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
    const res = await app.request('/api/v1/posts', { headers: { Authorization: 'Bearer token' } })
    expect(await res.json()).toEqual({ errorCode: 'ADMIN_ACCOUNT_APP_FORBIDDEN_403' })
  })

  it.each(['ATHLETE', 'TRAINER'])('leaves %s accounts alone', async (type) => {
    expect(await statusFor(type, '/me/dashboard')).toBe(200)
    expect(await statusFor(type, '/posts')).toBe(200)
  })
})
