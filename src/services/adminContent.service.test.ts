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

vi.mock('../repositories/base.repository.js', () => ({
  db: {
    user: { findUnique: (...a: unknown[]) => userFindUnique(...a), create: (...a: unknown[]) => userCreate(...a) },
    post: { update: (...a: unknown[]) => postUpdate(...a) },
  },
}))
vi.mock('../config/supabase.js', () => ({
  supabaseAdmin: {
    auth: { admin: { createUser: (...a: unknown[]) => createUser(...a), deleteUser: (...a: unknown[]) => deleteUser(...a) } },
  },
}))
vi.mock('./posts.service.js', () => ({
  updatePost: (...a: unknown[]) => updatePost(...a),
  deletePost: (...a: unknown[]) => deletePost(...a),
}))
vi.mock('./publicFeed.service.js', () => ({ invalidatePublicFeed: () => invalidatePublicFeed() }))

const { createAccount, editPost, removePost } = await import('./adminContent.service.js')

const SUPER = { userId: 'super-1', type: 'SUPER_ADMIN' as const }
const ADMIN = { userId: 'admin-1', type: 'ADMIN' as const }
const NEW = { email: 'new@fitora.test', username: 'new_admin', password: 'Str0ng!pass', type: 'ADMIN' as const }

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
})

describe('createAccount', () => {
  it('lets a super admin create a confirmed admin account', async () => {
    const out = await createAccount(SUPER, NEW)
    expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ email: NEW.email, email_confirm: true }))
    expect(userCreate.mock.calls[0]![0].data).toMatchObject({ userId: 'auth-1', username: 'new_admin', type: 'ADMIN' })
    expect(out.type).toBe('ADMIN')
  })

  it('refuses admin creation by a plain admin, before touching Supabase', async () => {
    await expect(createAccount(ADMIN, NEW)).rejects.toMatchObject({ statusCode: 403 })
    expect(createUser).not.toHaveBeenCalled()
  })

  it('lets a plain admin create an athlete', async () => {
    await expect(createAccount(ADMIN, { ...NEW, type: 'ATHLETE' })).resolves.toMatchObject({ type: 'ATHLETE' })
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
    await editPost(ADMIN, 'p1', { visibility: 'PRIVATE' })
    expect(updatePost).toHaveBeenCalledWith('p1', 'admin-1', 'ADMIN', { content: undefined, visibility: 'private' })
    expect(postUpdate).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { featuredAt: null } })
    expect(invalidatePublicFeed).toHaveBeenCalled()
  })

  it('keeps the feature when only the caption changes', async () => {
    await editPost(ADMIN, 'p1', { content: 'tidied caption' })
    expect(postUpdate).not.toHaveBeenCalled()
  })

  it('deletes through the post service and refreshes Explore', async () => {
    await removePost(ADMIN, 'p1')
    expect(deletePost).toHaveBeenCalledWith('p1', 'admin-1', 'ADMIN')
    expect(invalidatePublicFeed).toHaveBeenCalled()
  })
})
