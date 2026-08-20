import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * Permission rules for the backoffice.
 *
 * `ADMIN` may read and update users; only `SUPER_ADMIN` may delete. The route
 * enforces that with a stacked `authorize('SUPER_ADMIN')`, but these assertions
 * cover the service directly — a rule this consequential should not rest on the
 * caller having wired the middleware correctly.
 */

const findUnique = vi.fn()
const update = vi.fn()
const count = vi.fn()

vi.mock('../repositories/user.repository.js', () => ({
  userRepository: {
    findUnique: (...a: unknown[]) => findUnique(...a),
    update: (...a: unknown[]) => update(...a),
    count: (...a: unknown[]) => count(...a),
    findMany: vi.fn(),
  },
}))

vi.mock('./stats.service.js', () => ({ getDashboardStats: vi.fn() }))

const { softDeleteAdminUser, updateAdminUser } = await import('./admin.service.js')

const SUPER = 'super-1'
const ADMIN = 'admin-1'
const TARGET = 'user-1'

function existingUser(over: Record<string, unknown> = {}) {
  return { userId: TARGET, type: 'ATHLETE', status: 'ACTIVE', deletedAt: null, ...over }
}

beforeEach(() => {
  findUnique.mockReset()
  update.mockReset()
  count.mockReset()
  update.mockResolvedValue({ userId: TARGET })
  count.mockResolvedValue(1)
})

describe('deleting users is super-admin only', () => {
  it('rejects a plain ADMIN', async () => {
    await expect(softDeleteAdminUser(ADMIN, 'ADMIN', TARGET)).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(update).not.toHaveBeenCalled()
  })

  it('rejects an ATHLETE outright', async () => {
    await expect(softDeleteAdminUser('u9', 'ATHLETE', TARGET)).rejects.toMatchObject({
      statusCode: 403,
    })
  })

  it('rejects a TRAINER outright', async () => {
    await expect(softDeleteAdminUser('t9', 'TRAINER', TARGET)).rejects.toMatchObject({
      statusCode: 403,
    })
  })

  it('allows a SUPER_ADMIN', async () => {
    findUnique.mockResolvedValue(existingUser())
    await softDeleteAdminUser(SUPER, 'SUPER_ADMIN', TARGET)
    expect(update).toHaveBeenCalledOnce()
  })

  /** The role check must come before any lookup, so ADMIN cannot probe existence. */
  it('refuses ADMIN without even reading the target', async () => {
    await expect(softDeleteAdminUser(ADMIN, 'ADMIN', TARGET)).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(findUnique).not.toHaveBeenCalled()
  })
})

describe('deletion is soft, never destructive', () => {
  it('sets deletedAt and drops status to INACTIVE', async () => {
    findUnique.mockResolvedValue(existingUser())
    await softDeleteAdminUser(SUPER, 'SUPER_ADMIN', TARGET)

    const arg = update.mock.calls[0]![0] as { where: unknown; data: Record<string, unknown> }
    expect(arg.where).toEqual({ userId: TARGET })
    expect(arg.data.deletedAt).toBeInstanceOf(Date)
    expect(arg.data.status).toBe('INACTIVE')
  })
})

describe('guard rails', () => {
  it('refuses self-deletion', async () => {
    await expect(softDeleteAdminUser(SUPER, 'SUPER_ADMIN', SUPER)).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(update).not.toHaveBeenCalled()
  })

  it('404s on a user that does not exist', async () => {
    findUnique.mockResolvedValue(null)
    await expect(softDeleteAdminUser(SUPER, 'SUPER_ADMIN', TARGET)).rejects.toMatchObject({
      statusCode: 404,
    })
  })

  it('404s on an already-deleted user rather than deleting twice', async () => {
    findUnique.mockResolvedValue(existingUser({ deletedAt: new Date() }))
    await expect(softDeleteAdminUser(SUPER, 'SUPER_ADMIN', TARGET)).rejects.toMatchObject({
      statusCode: 404,
    })
    expect(update).not.toHaveBeenCalled()
  })

  /**
   * Role changes are themselves super-admin-only, so removing the last one
   * leaves nobody who can ever appoint another — an unrecoverable lockout.
   */
  it('refuses to delete the last super admin', async () => {
    findUnique.mockResolvedValue(existingUser({ type: 'SUPER_ADMIN' }))
    count.mockResolvedValue(0)

    await expect(softDeleteAdminUser(SUPER, 'SUPER_ADMIN', TARGET)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'LAST_SUPER_ADMIN_409',
    })
    expect(update).not.toHaveBeenCalled()
  })

  it('allows deleting a super admin while another remains', async () => {
    findUnique.mockResolvedValue(existingUser({ type: 'SUPER_ADMIN' }))
    count.mockResolvedValue(1)

    await softDeleteAdminUser(SUPER, 'SUPER_ADMIN', TARGET)
    expect(update).toHaveBeenCalledOnce()
  })

  it('excludes the target itself when counting remaining super admins', async () => {
    findUnique.mockResolvedValue(existingUser({ type: 'SUPER_ADMIN' }))
    count.mockResolvedValue(1)
    await softDeleteAdminUser(SUPER, 'SUPER_ADMIN', TARGET)

    const arg = count.mock.calls[0]![0] as { where: Record<string, unknown> }
    expect(arg.where).toMatchObject({
      type: 'SUPER_ADMIN',
      deletedAt: null,
      userId: { not: TARGET },
    })
  })

  it('does not run the last-super-admin check for ordinary users', async () => {
    findUnique.mockResolvedValue(existingUser({ type: 'ATHLETE' }))
    await softDeleteAdminUser(SUPER, 'SUPER_ADMIN', TARGET)
    expect(count).not.toHaveBeenCalled()
  })
})

/** Update stays open to ADMIN — only delete is restricted. */
describe('ADMIN keeps the rest of CRUD', () => {
  it('can change a user status', async () => {
    findUnique.mockResolvedValue(existingUser())
    await updateAdminUser(ADMIN, 'ADMIN', TARGET, { status: 'SUSPENDED' })
    expect(update).toHaveBeenCalledOnce()
  })

  it('still cannot change roles', async () => {
    findUnique.mockResolvedValue(existingUser())
    await expect(
      updateAdminUser(ADMIN, 'ADMIN', TARGET, { type: 'TRAINER' }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('still cannot touch a super admin', async () => {
    findUnique.mockResolvedValue(existingUser({ type: 'SUPER_ADMIN' }))
    await expect(
      updateAdminUser(ADMIN, 'ADMIN', TARGET, { status: 'SUSPENDED' }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })
})
