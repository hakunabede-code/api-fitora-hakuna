import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'

/**
 * The real admin routes and auth checks, with data access mocked. What matters
 * here: who can reach what, that emails stay with super admins, and that actions
 * land in the activity log.
 */

const ensureDbUser = vi.fn()
const listAdminUsers = vi.fn()
const withAccountDetails = vi.fn()
const sendPasswordReset = vi.fn()
const recordAdminAction = vi.fn()
const listAdminActions = vi.fn()
const findAuthUserByEmail = vi.fn()
const dismissReports = vi.fn()
const dismissUserReports = vi.fn()
const updateAdminUser = vi.fn()
const editPost = vi.fn()
const removePost = vi.fn()
const createAccount = vi.fn()
const setPostHidden = vi.fn()
const listPostsForAdmin = vi.fn()
const resetMfa = vi.fn()

vi.mock('../redis/accessTokenBlacklist.js', () => ({ isAccessTokenBlacklisted: async () => false }))
vi.mock('../redis/authTokenCache.js', () => ({
  resolveAuthUserForToken: async () => ({ id: 'actor-id', email: 'a@fitora.test', email_confirmed_at: 'now', user_metadata: {} }),
}))
vi.mock('../services/auth/bootstrap.js', () => ({ ensureDbUser: (...a: unknown[]) => ensureDbUser(...a) }))
vi.mock('../services/auth/username.js', () => ({ deriveUsernameFromIdentity: () => 'actor' }))
vi.mock('../services/auth/authUserLookup.js', () => ({ findAuthUserByEmail: (...a: unknown[]) => findAuthUserByEmail(...a) }))
vi.mock('../services/admin.service.js', () => ({
  listAdminUsers: (...a: unknown[]) => listAdminUsers(...a),
  updateAdminUser: (...a: unknown[]) => updateAdminUser(...a),
  getAdminDashboard: vi.fn(),
  softDeleteAdminUser: vi.fn(),
}))
vi.mock('../services/adminAccounts.service.js', () => ({
  withAccountDetails: (...a: unknown[]) => withAccountDetails(...a),
  sendPasswordReset: (...a: unknown[]) => sendPasswordReset(...a),
}))
vi.mock('../services/adminAudit.service.js', () => ({
  recordAdminAction: (...a: unknown[]) => recordAdminAction(...a),
  listAdminActions: (...a: unknown[]) => listAdminActions(...a),
}))
vi.mock('../services/adminReports.service.js', () => ({
  listReportedPosts: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
  dismissReports: (...a: unknown[]) => dismissReports(...a),
  listReportedUsers: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
  dismissUserReports: (...a: unknown[]) => dismissUserReports(...a),
  postAuthorUsername: async () => 'author',
}))
vi.mock('../services/adminTrainers.service.js', () => ({
  listTrainers: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 20 })),
  changeTrainerStatus: vi.fn(),
}))
vi.mock('../services/adminContent.service.js', () => ({
  editPost: (...a: unknown[]) => editPost(...a),
  removePost: (...a: unknown[]) => removePost(...a),
  createAccount: (...a: unknown[]) => createAccount(...a),
  setPostHidden: (...a: unknown[]) => setPostHidden(...a),
}))
vi.mock('../services/publicFeed.service.js', () => ({
  listPostsForAdmin: (...a: unknown[]) => listPostsForAdmin(...a),
}))
vi.mock('../services/auth/staffMfa.service.js', () => ({
  accessTokenPassedMfa: () => true,
  resetMfa: (...a: unknown[]) => resetMfa(...a),
}))

const { default: adminRoutes } = await import('./admin.routes.js')
const { errorHandler } = await import('../middleware/errorHandler.middleware.js')

const app = new Hono<AppEnv>()
app.onError(errorHandler)
app.route('/api/v1/admin', adminRoutes)

const USER_ID = '11111111-1111-4111-8111-111111111111'
const row = { userId: USER_ID, username: 'runner', name: null, type: 'ATHLETE', status: 'ACTIVE' }

const call = (type: string, path: string, init: RequestInit = {}) => {
  ensureDbUser.mockResolvedValue({ type, status: 'ACTIVE', deletedAt: null, username: 'actor', name: null })
  return app.request(`/api/v1/admin${path}`, {
    ...init,
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  listAdminUsers.mockResolvedValue({ items: [row], total: 1, page: 1, limit: 20 })
  withAccountDetails.mockImplementation(async (users: object[]) => users.map((u) => ({ ...u, email: 'runner@fitora.test' })))
  listAdminActions.mockResolvedValue({ items: [], total: 0, page: 1, limit: 50 })
  sendPasswordReset.mockResolvedValue({ userId: USER_ID, username: 'runner' })
  editPost.mockResolvedValue({ id: 'p1' })
  removePost.mockResolvedValue({ id: 'p1' })
  setPostHidden.mockResolvedValue({ id: 'p1', hiddenAt: new Date() })
  createAccount.mockResolvedValue({ userId: USER_ID, username: 'runner', type: 'ATHLETE', inviteSent: true })
  listPostsForAdmin.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 })
  resetMfa.mockResolvedValue({ removed: 1 })
})

describe('user emails', () => {
  it('a super admin gets them', async () => {
    const res = await call('SUPER_ADMIN', '/users')
    const body = (await res.json()) as { data: object[] }
    expect(body.data[0]).toHaveProperty('email', 'runner@fitora.test')
  })

  it('a plain admin never does, and does not trigger the lookup', async () => {
    const res = await call('ADMIN', '/users')
    const body = (await res.json()) as { data: object[] }
    expect(body.data[0]).not.toHaveProperty('email')
    expect(withAccountDetails).not.toHaveBeenCalled()
  })

  it('a super admin can search by exact email', async () => {
    findAuthUserByEmail.mockResolvedValue({ id: USER_ID })
    await call('SUPER_ADMIN', '/users?search=runner@fitora.test')
    expect(listAdminUsers.mock.calls[0]![0]).toMatchObject({ emailMatchUserId: USER_ID })
  })

  it('a plain admin cannot probe which emails exist through search', async () => {
    await call('ADMIN', '/users?search=runner@fitora.test')
    expect(findAuthUserByEmail).not.toHaveBeenCalled()
    expect(listAdminUsers.mock.calls[0]![0].emailMatchUserId).toBeUndefined()
  })
})

describe('super-admin only routes', () => {
  it.each<[string, string, object?]>([
    ['/activity-log', 'GET'],
    [`/users/${USER_ID}/reset-mfa`, 'POST'],
    ['/posts/p1', 'PATCH', { content: 'rewritten' }],
    ['/posts/p1', 'DELETE'],
    ['/users', 'POST', { email: 'a@fitora.test', username: 'someone', type: 'ATHLETE' }],
    [`/users/${USER_ID}`, 'DELETE'],
  ])('%s (%s) refuses a plain admin', async (path, method, body) => {
    const res = await call('ADMIN', path, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
    expect(res.status).toBe(403)
    for (const fn of [listAdminActions, resetMfa, editPost, removePost, createAccount]) expect(fn).not.toHaveBeenCalled()
  })

  it.each([
    ['/posts/p1', 'PATCH', { content: 'rewritten' }, editPost],
    ['/posts/p1', 'DELETE', undefined, removePost],
    ['/users', 'POST', { email: 'a@fitora.test', username: 'someone', type: 'ATHLETE' }, createAccount],
    [`/users/${USER_ID}/reset-mfa`, 'POST', undefined, resetMfa],
  ])('%s (%s) works for a super admin', async (path, method, body, service) => {
    await call('SUPER_ADMIN', path as string, { method: method as string, ...(body ? { body: JSON.stringify(body) } : {}) })
    expect(service).toHaveBeenCalled()
  })

  it('a new account can no longer be given a password', async () => {
    await call('SUPER_ADMIN', '/users', { method: 'POST', body: JSON.stringify({ email: 'a@fitora.test', username: 'someone', type: 'ADMIN', password: 'Str0ng!pass' }) })
    expect(createAccount.mock.calls[0]![1]).not.toHaveProperty('password')
  })

  it('the activity log opens for a super admin', async () => {
    expect((await call('SUPER_ADMIN', '/activity-log')).status).toBe(200)
  })
})

describe('shared admin routes', () => {
  it.each(['ADMIN', 'SUPER_ADMIN'])('%s can work the report and trainer queues', async (type) => {
    expect((await call(type, '/reports')).status).toBe(200)
    expect((await call(type, '/reports/users')).status).toBe(200)
    expect((await call(type, '/trainers')).status).toBe(200)
  })

  it.each(['ATHLETE', 'TRAINER'])('%s cannot', async (type) => {
    expect((await call(type, '/reports')).status).toBe(403)
    expect((await call(type, '/reports/users')).status).toBe(403)
    expect((await call(type, '/trainers')).status).toBe(403)
  })
})

describe('what a team member can do', () => {
  it('hides and unhides posts', async () => {
    const res = await call('ADMIN', '/posts/p1/hidden', { method: 'PATCH', body: JSON.stringify({ hidden: true }) })
    expect(res.status).toBe(200)
    expect(recordAdminAction.mock.calls[0]![1]).toMatchObject({ action: 'POST_HIDDEN', targetId: 'p1' })
  })

  it('sends a reset for a member, and the service gets to check who the target is', async () => {
    await call('ADMIN', `/users/${USER_ID}/password-reset`, { method: 'POST' })
    expect(sendPasswordReset).toHaveBeenCalledWith('ADMIN', USER_ID)
  })

  it('the post list knows who is asking, so it can limit private posts', async () => {
    await call('ADMIN', '/posts')
    expect(listPostsForAdmin.mock.calls[0]![0]).toMatchObject({ actorType: 'ADMIN' })
  })
})

describe('activity log entries', () => {
  it('records a role change with who did it', async () => {
    updateAdminUser.mockResolvedValue({ ...row, type: 'ADMIN' })
    await call('SUPER_ADMIN', `/users/${USER_ID}`, { method: 'PATCH', body: JSON.stringify({ type: 'ADMIN' }) })
    expect(recordAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'actor-id', username: 'actor' }),
      expect.objectContaining({ action: 'USER_UPDATED', targetId: USER_ID, summary: 'Changed @runner role to ADMIN' }),
    )
  })

  it('records a password reset without the email address', async () => {
    await call('SUPER_ADMIN', `/users/${USER_ID}/password-reset`, { method: 'POST' })
    const entry = recordAdminAction.mock.calls[0]![1]
    expect(entry.summary).toBe('Sent a password reset email to @runner')
    expect(JSON.stringify(entry)).not.toContain('fitora.test')
  })

  it('records dismissed reports', async () => {
    dismissReports.mockResolvedValue({ postId: 'p1', dismissed: 2 })
    await call('ADMIN', '/posts/p1/reports', { method: 'DELETE' })
    expect(recordAdminAction.mock.calls[0]![1]).toMatchObject({ action: 'REPORTS_DISMISSED', targetId: 'p1' })
  })

  it('records dismissed profile reports by username only', async () => {
    dismissUserReports.mockResolvedValue({ userId: USER_ID, dismissed: 3, username: 'runner' })
    await call('ADMIN', `/users/${USER_ID}/reports`, { method: 'DELETE' })
    expect(recordAdminAction.mock.calls[0]![1]).toMatchObject({
      action: 'USER_REPORTS_DISMISSED',
      targetId: USER_ID,
      summary: 'Dismissed 3 report(s) on @runner',
    })
  })

  it('records nothing when the action fails', async () => {
    updateAdminUser.mockRejectedValue(new Error('nope'))
    await call('SUPER_ADMIN', `/users/${USER_ID}`, { method: 'PATCH', body: JSON.stringify({ type: 'ADMIN' }) })
    expect(recordAdminAction).not.toHaveBeenCalled()
  })
})
