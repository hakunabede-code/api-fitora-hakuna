import { describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'

vi.mock('../services/auth/index.js', () => ({
  login: async () => ({ accessToken: 'access', refreshToken: 'refresh', user: { userId: 'u1' } }),
}))

const { login } = await import('./auth.controller.js')

const app = new Hono<AppEnv>()
app.post('/login', (c) => {
  c.set('validatedBody' as never, { email: 'a@fitora.test', password: 'x' } as never)
  return login(c)
})

describe('login', () => {
  it('returns the refresh token in the body as well as the cookie, for browsers that block the cookie', async () => {
    const res = await app.request('/login', { method: 'POST' })
    const body = (await res.json()) as { data: { accessToken: string; refreshToken: string } }
    expect(body.data).toMatchObject({ accessToken: 'access', refreshToken: 'refresh' })
    expect(res.headers.get('set-cookie')).toContain('fp_sb_refresh')
  })
})
