import { describe, expect, it, vi } from 'vitest'

vi.mock('./authUserLookup.js', () => ({ findAuthUserByEmail: vi.fn() }))

const { formatSessionUser, formatUserResponse } = await import('./userPayload.js')
type AuthUser = Parameters<typeof formatSessionUser>[0]

const at = (day: number) => new Date(Date.UTC(2026, 11, day))
const user: AuthUser = {
  userId: 'u1',
  email: 'a@fitora.test',
  username: 'aina',
  fullName: 'Aina',
  name: 'Aina',
  type: 'ATHLETE',
  status: 'ACTIVE',
  isEmailVerified: true,
  emailVerifiedAt: at(1),
  lastLoginAt: at(20),
  createdAt: at(1),
  updatedAt: at(10),
  hasPasswordLogin: true,
  hasGoogleLogin: false,
  profile: null,
  documents: [],
}

describe('formatSessionUser', () => {
  it('carries what the account status screen shows, the same as /auth/me', () => {
    const session = formatSessionUser(user)
    const me = formatUserResponse(user)
    for (const key of ['isEmailVerified', 'emailVerifiedAt', 'lastLoginAt', 'createdAt', 'updatedAt'] as const) {
      expect(session[key]).toEqual(me[key])
    }
    expect(session.isEmailVerified).toBe(true)
  })

  it('does not call an unverified account verified', () => {
    expect(formatSessionUser({ ...user, isEmailVerified: false, emailVerifiedAt: null }).isEmailVerified).toBe(false)
  })

  it('still leaves out the profile, which /auth/me is for', () => {
    expect(formatSessionUser(user)).not.toHaveProperty('profile')
  })
})
