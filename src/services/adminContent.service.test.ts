import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * Backoffice account creation and post moderation.
 *
 * The rules worth pinning: only a super admin can mint admins, a username clash
 * stops before anything is created in Supabase, and a failed profile insert
 * removes the auth user again so no half-made account is left behind.
 */

const userFindUnique = vi.fn()
const userCreate = vi.fn()
const postUpdate = vi.fn()
const createUser = vi.fn()
const deleteUser = vi.fn()
const updatePost = vi.fn()
const deletePost = vi.fn()
const invalidatePublicFeed = vi.fn()
const sendAccountInvite = vi.fn()
const postFindUnique = vi.fn()
const invalidateFeed = vi.fn()

vi.mock('../repositories/base.repository.js', () => ({
  db: {
    user: { findUnique: (...a: unknown[]) => userFindUnique(...a), create: (...a: unknown[]) => userCreate(...a) },
    post: { update: (...a: unknown[]) => postUpdate(...a), findUnique: (...a: unknown[]) => postFindUnique(...a) },
  },
}))
vi.mock('../config/supabase.js', () => ({
  supabaseAdmin: {
    auth: { admin: { createUser: (...a: unknown[]) => createUser(...a), deleteUser: (...a: unknown[]) => deleteUser(...a) } },
  },
}))
vi.mock('./auth/passwordReset.service.js', () => ({ sendAccountInvite: (...a: unknown[]) => sendAccountInvite(...a) }))
vi.mock('./cacheInvalidation.service.js', () => ({ invalidateFeedCachesForPostEngagement: (...a: unknown[]) => invalidateFeed(...a) }))
vi.mock('./posts.service.js', () => ({
  updatePost: (...a: unknown[]) => updatePost(...a),
  deletePost: (...a: unknown[]) => deletePost(...a),
}))
vi.mock('./publicFeed.service.js', () => ({ invalidatePublicFeed: () => invalidatePublicFeed() }))

const { createAccount, editPost, removePost, setPostHidden } = await import('./adminContent.service.js')

const SUPER = { userId: 'super-1', type: 'SUPER_ADMIN' as const }
const ADMIN = { userId: 'admin-1', type: 'ADMIN' as const }
const NEW = { email: 'new@fitora.test', username: 'new_admin', type: 'ADMIN' as const }

beforeEach(() => {
  for (const m of [userFindUnique, userCreate, postUpdate, createUser, deleteUser, updatePost, deletePost, invalidatePublicFeed]) {
    m.mockReset()
  }
  userFindUnique.mockResolvedValue(null)
  createUser.mockResolvedValue({ data: { user: { id: 'auth-1' } }, error: null })
  deleteUser.mockResolvedValue({})
  userCreate.mockImplementation(({ data }) => Promise.resolve({ ...data, createdAt: new Date(), updatedAt: new Date() }))
  updatePost.mockResolvedValue({ id: 'p1', content: 'x', visibility: 'PRIVATE' })
  invalidatePublicFeed.mockResolvedValue(undefined)
  sendAccountInvite.mockReset()
  sendAccountInvite.mockResolvedValue(undefined)
  postFindUnique.mockReset()
  invalidateFeed.mockReset()
})

describe('createAccount', () => {
  it('lets a super admin create a confirmed admin account and emails them the link', async () => {
    const out = await createAccount(SUPER, NEW)
    expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ email: NEW.email, email_confirm: true }))
    expect(sendAccountInvite).toHaveBeenCalledWith(NEW.email, 'auth-1', null)
    expect(out.inviteSent).toBe(true)
    expect(userCreate.mock.calls[0]![0].data).toMatchObject({ userId: 'auth-1', username: 'new_admin', type: 'ADMIN' })
    expect(out.type).toBe('ADMIN')
  })

  it('refuses any account creation by a plain admin, before touching Supabase', async () => {
    await expect(createAccount(ADMIN, NEW)).rejects.toMatchObject({ statusCode: 403 })
    await expect(createAccount(ADMIN, { ...NEW, type: 'ATHLETE' })).rejects.toMatchObject({ statusCode: 403 })
    expect(createUser).not.toHaveBeenCalled()
  })

  it('nobody but the person ever knows the password: it is random and not returned', async () => {
    const out = await createAccount(SUPER, NEW)
    const first = createUser.mock.calls[0]![0].password as string
    await createAccount(SUPER, { ...NEW, username: 'other_admin' })
    expect(first.length).toBeGreaterThan(40)
    expect(createUser.mock.calls[1]![0].password).not.toBe(first)
    expect(JSON.stringify(out)).not.toContain(first)
  })

  it('keeps the account if the email fails, and says so', async () => {
    sendAccountInvite.mockRejectedValue(new Error('smtp down'))
    const out = await createAccount(SUPER, NEW)
    expect(out.inviteSent).toBe(false)
    expect(deleteUser).not.toHaveBeenCalled()
  })

  it('stops on a taken username without creating an auth user', async () => {
    userFindUnique.mockResolvedValue({ userId: 'someone' })
    await expect(createAccount(SUPER, NEW)).rejects.toMatchObject({ statusCode: 409 })
    expect(createUser).not.toHaveBeenCalled()
  })

  it('maps a duplicate email to 409', async () => {
    createUser.mockResolvedValue({ data: { user: null }, error: { message: 'A user with this email address has already been registered' } })
    await expect(createAccount(SUPER, NEW)).rejects.toMatchObject({ statusCode: 409, errorCode: 'DUPLICATE_EMAIL_409' })
  })

  it('removes the auth user again when the profile row cannot be written', async () => {
    userCreate.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }))
    await expect(createAccount(SUPER, NEW)).rejects.toMatchObject({ statusCode: 409 })
    expect(deleteUser).toHaveBeenCalledWith('auth-1')
  })
})

describe('post moderation', () => {
  it('unfeatures a post that is made non-public and refreshes Explore', async () => {
    await editPost(SUPER, 'p1', { visibility: 'PRIVATE' })
    expect(updatePost).toHaveBeenCalledWith('p1', SUPER.userId, 'SUPER_ADMIN', { content: undefined, visibility: 'private' })
    expect(postUpdate).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { featuredAt: null } })
    expect(invalidatePublicFeed).toHaveBeenCalled()
  })

  it('keeps the feature when only the caption changes', async () => {
    await editPost(SUPER, 'p1', { content: 'tidied caption' })
    expect(postUpdate).not.toHaveBeenCalled()
  })

  it('deletes through the post service and refreshes Explore', async () => {
    await removePost(SUPER, 'p1')
    expect(deletePost).toHaveBeenCalledWith('p1', SUPER.userId, 'SUPER_ADMIN')
    expect(invalidatePublicFeed).toHaveBeenCalled()
  })

  it('a plain admin can neither rewrite nor permanently delete, even past the route', async () => {
    await expect(editPost(ADMIN, 'p1', { content: 'x' })).rejects.toMatchObject({ statusCode: 403 })
    await expect(removePost(ADMIN, 'p1')).rejects.toMatchObject({ statusCode: 403 })
    expect(updatePost).not.toHaveBeenCalled()
    expect(deletePost).not.toHaveBeenCalled()
  })
})

describe('setPostHidden', () => {
  const stored = (visibility: string, reports = 0, hiddenAt: Date | null = null) => ({ visibility, hiddenAt, _count: { reports } })

  beforeEach(() => postUpdate.mockResolvedValue({ id: 'p1', hiddenAt: new Date() }))

  it('hiding also takes it out of Explore and clears every feed cache', async () => {
    postFindUnique.mockResolvedValue(stored('PUBLIC'))
    await setPostHidden(ADMIN, 'p1', true)
    expect(postUpdate.mock.calls[0]![0].data).toMatchObject({ featuredAt: null })
    expect(postUpdate.mock.calls[0]![0].data.hiddenAt).toBeInstanceOf(Date)
    expect(invalidateFeed).toHaveBeenCalledWith('p1')
    expect(invalidatePublicFeed).toHaveBeenCalled()
  })

  it('unhiding puts it back without re-featuring it', async () => {
    postFindUnique.mockResolvedValue(stored('PUBLIC', 0, new Date()))
    await setPostHidden(ADMIN, 'p1', false)
    expect(postUpdate.mock.calls[0]![0].data).toEqual({ hiddenAt: null })
  })

  it.each(['FRIENDS', 'PRIVATE'])('a plain admin cannot reach an unreported %s post', async (visibility) => {
    postFindUnique.mockResolvedValue(stored(visibility))
    await expect(setPostHidden(ADMIN, 'p1', true)).rejects.toMatchObject({ statusCode: 404 })
    expect(postUpdate).not.toHaveBeenCalled()
  })

  it('a plain admin can act on a private post once it is reported', async () => {
    postFindUnique.mockResolvedValue(stored('PRIVATE', 1))
    await expect(setPostHidden(ADMIN, 'p1', true)).resolves.toBeTruthy()
  })

  it('a super admin can act on any post', async () => {
    postFindUnique.mockResolvedValue(stored('PRIVATE'))
    await expect(setPostHidden(SUPER, 'p1', true)).resolves.toBeTruthy()
  })
})
