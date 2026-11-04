import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Super-admin tools, at the service level. The rules worth pinning: the last
 * super admin cannot step down, trainer changes keep the directory consistent,
 * and a failed audit write never fails the action that already happened.
 */

const m = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  userCount: vi.fn(),
  userUpdate: vi.fn(),
  dbUserUpdateMany: vi.fn(),
  profileFindUnique: vi.fn(),
  profileUpdate: vi.fn(),
  transaction: vi.fn(),
  auditCreate: vi.fn(),
  reportDeleteMany: vi.fn(),
  getUserById: vi.fn(),
  forgotPassword: vi.fn(),
  invalidateProfile: vi.fn(),
}))

vi.mock('../repositories/user.repository.js', () => ({
  userRepository: { findUnique: m.userFindUnique, count: m.userCount, update: m.userUpdate },
}))
vi.mock('../repositories/base.repository.js', () => ({
  db: {
    user: { updateMany: m.dbUserUpdateMany },
    trainerProfile: { findUnique: m.profileFindUnique, update: m.profileUpdate },
    adminAuditLog: { create: m.auditCreate },
    postReport: { deleteMany: m.reportDeleteMany },
    $transaction: m.transaction,
  },
}))
vi.mock('../config/logger.js', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock('../config/supabase.js', () => ({ supabaseAdmin: { auth: { admin: { getUserById: m.getUserById } } } }))
vi.mock('./auth/passwordReset.service.js', () => ({ forgotPassword: m.forgotPassword }))
vi.mock('./auth/profile.service.js', () => ({ invalidateProfileMeCache: m.invalidateProfile }))
vi.mock('./postImageUrl.service.js', () => ({ batchResolvePostImageUrls: vi.fn() }))
vi.mock('./stats.service.js', () => ({ getDashboardStats: vi.fn() }))

const { updateAdminUser } = await import('./admin.service.js')
const { sendPasswordReset, withAccountDetails } = await import('./adminAccounts.service.js')
const { changeTrainerStatus } = await import('./adminTrainers.service.js')
const { recordAdminAction } = await import('./adminAudit.service.js')
const { dismissReports } = await import('./adminReports.service.js')

beforeEach(() => {
  vi.clearAllMocks()
  m.transaction.mockImplementation(async (ops: unknown[]) => Promise.all(ops))
  m.profileUpdate.mockImplementation(async ({ data }: { data: { status: string } }) => ({ userId: 'u1', status: data.status }))
  m.dbUserUpdateMany.mockResolvedValue({ count: 1 })
})

describe('the last super admin', () => {
  const superTarget = { userId: 'me', type: 'SUPER_ADMIN', status: 'ACTIVE', deletedAt: null }

  it('cannot demote themselves to admin and lock everyone out', async () => {
    m.userFindUnique.mockResolvedValue(superTarget)
    m.userCount.mockResolvedValue(0)
    await expect(updateAdminUser('me', 'SUPER_ADMIN', 'me', { type: 'ADMIN' })).rejects.toMatchObject({ errorCode: 'LAST_SUPER_ADMIN_409' })
    expect(m.userUpdate).not.toHaveBeenCalled()
  })

  it('can step down once there is another one', async () => {
    m.userFindUnique.mockResolvedValue(superTarget)
    m.userCount.mockResolvedValue(1)
    m.userUpdate.mockResolvedValue({ userId: 'me' })
    await updateAdminUser('me', 'SUPER_ADMIN', 'me', { type: 'ADMIN' })
    expect(m.userUpdate).toHaveBeenCalled()
  })

  it('changing their status alone is not a demotion', async () => {
    m.userFindUnique.mockResolvedValue(superTarget)
    m.userUpdate.mockResolvedValue({ userId: 'me' })
    await updateAdminUser('other', 'SUPER_ADMIN', 'me', { status: 'INACTIVE' })
    expect(m.userCount).not.toHaveBeenCalled()
  })
})

describe('staff accounts', () => {
  const target = (type: string) => ({ userId: 'other', type, status: 'ACTIVE', deletedAt: null })

  it.each(['ADMIN', 'SUPER_ADMIN'])('a team member cannot change a %s account', async (type) => {
    m.userFindUnique.mockResolvedValue(target(type))
    await expect(updateAdminUser('me', 'ADMIN', 'other', { status: 'SUSPENDED' })).rejects.toMatchObject({ statusCode: 403 })
    expect(m.userUpdate).not.toHaveBeenCalled()
  })

  it('a team member can still suspend a member', async () => {
    m.userFindUnique.mockResolvedValue(target('ATHLETE'))
    m.userUpdate.mockResolvedValue({ userId: 'other' })
    await updateAdminUser('me', 'ADMIN', 'other', { status: 'SUSPENDED' })
    expect(m.userUpdate).toHaveBeenCalled()
  })

  it('nobody can grant super admin through the API, not even a super admin', async () => {
    m.userFindUnique.mockResolvedValue(target('ADMIN'))
    await expect(updateAdminUser('me', 'SUPER_ADMIN', 'other', { type: 'SUPER_ADMIN' })).rejects.toMatchObject({ statusCode: 403 })
    expect(m.userUpdate).not.toHaveBeenCalled()
  })
})

describe('account details', () => {
  const authUser = {
    email: 'runner@fitora.test',
    email_confirmed_at: '2026-01-01',
    last_sign_in_at: '2026-11-01',
    identities: [{ provider: 'email' }, { provider: 'google' }],
  }

  it('merges email and sign-in facts into each row', async () => {
    m.getUserById.mockResolvedValue({ data: { user: authUser }, error: null })
    const [row] = await withAccountDetails([{ userId: 'u1', username: 'runner' }])
    expect(row).toMatchObject({ username: 'runner', email: 'runner@fitora.test', lastSignInAt: '2026-11-01', signInMethods: ['email', 'google'] })
  })

  it('one failed lookup leaves that row blank instead of failing the page', async () => {
    m.getUserById.mockResolvedValueOnce({ data: { user: authUser }, error: null }).mockRejectedValueOnce(new Error('down'))
    const rows = await withAccountDetails([{ userId: 'u1' }, { userId: 'u2' }])
    expect(rows[0]!.email).toBe('runner@fitora.test')
    expect(rows[1]!.email).toBeNull()
  })
})

describe('sendPasswordReset', () => {
  it.each(['ADMIN', 'SUPER_ADMIN'])('a team member cannot reach a %s account', async (type) => {
    m.userFindUnique.mockResolvedValue({ userId: 'u1', username: 'staff', type, deletedAt: null })
    await expect(sendPasswordReset('ADMIN', 'u1')).rejects.toMatchObject({ statusCode: 403 })
    expect(m.forgotPassword).not.toHaveBeenCalled()
  })

  it('a team member can help a locked-out member', async () => {
    m.userFindUnique.mockResolvedValue({ userId: 'u1', username: 'runner', type: 'ATHLETE', deletedAt: null })
    m.getUserById.mockResolvedValue({ data: { user: { email: 'runner@fitora.test' } }, error: null })
    const out = await sendPasswordReset('ADMIN', 'u1')
    expect(m.forgotPassword).toHaveBeenCalledWith('runner@fitora.test')
    expect(JSON.stringify(out)).not.toContain('fitora.test')
  })

  it('uses the normal reset email with no origin, so the link opens the member app', async () => {
    m.userFindUnique.mockResolvedValue({ userId: 'u1', username: 'runner', deletedAt: null })
    m.getUserById.mockResolvedValue({ data: { user: { email: 'runner@fitora.test' } }, error: null })
    await sendPasswordReset('SUPER_ADMIN', 'u1')
    expect(m.forgotPassword).toHaveBeenCalledWith('runner@fitora.test')
  })

  it('refuses a deleted account', async () => {
    m.userFindUnique.mockResolvedValue({ userId: 'u1', username: 'runner', deletedAt: new Date() })
    await expect(sendPasswordReset('SUPER_ADMIN', 'u1')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('changeTrainerStatus', () => {
  const profile = (status: string, paidAt: Date | null = new Date()) => ({ status, paidAt, user: { username: 'coach' } })

  it('suspending removes the trainer role, so they leave the directory', async () => {
    m.profileFindUnique.mockResolvedValue(profile('APPROVED'))
    const out = await changeTrainerStatus('SUPER_ADMIN', 'u1', 'SUSPEND')
    expect(out.status).toBe('SUSPENDED')
    expect(m.dbUserUpdateMany).toHaveBeenCalledWith({ where: { userId: 'u1', type: 'TRAINER' }, data: { type: 'ATHLETE' } })
    expect(m.invalidateProfile).toHaveBeenCalledWith('u1')
  })

  it('reinstating someone who paid makes them a trainer again', async () => {
    m.profileFindUnique.mockResolvedValue(profile('SUSPENDED'))
    const out = await changeTrainerStatus('SUPER_ADMIN', 'u1', 'REINSTATE')
    expect(out.status).toBe('APPROVED')
    expect(m.dbUserUpdateMany).toHaveBeenCalledWith({ where: { userId: 'u1', type: 'ATHLETE' }, data: { type: 'TRAINER' } })
  })

  it('reinstating someone who never paid only reopens their application', async () => {
    m.profileFindUnique.mockResolvedValue(profile('REJECTED', null))
    const out = await changeTrainerStatus('SUPER_ADMIN', 'u1', 'REINSTATE')
    expect(out.status).toBe('PENDING')
    expect(m.dbUserUpdateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: { type: 'TRAINER' } }))
  })

  it('a super admin can approve a pending trainer with no payment gateway', async () => {
    m.profileFindUnique.mockResolvedValue(profile('PENDING', null))
    const out = await changeTrainerStatus('SUPER_ADMIN', 'u1', 'APPROVE')
    expect(out.status).toBe('APPROVED')
    const data = m.profileUpdate.mock.calls[0]![0].data
    expect(data.paidAt).toBeInstanceOf(Date)
    expect(data.approvedAt).toBeInstanceOf(Date)
    expect(m.dbUserUpdateMany).toHaveBeenCalledWith({ where: { userId: 'u1', type: 'ATHLETE' }, data: { type: 'TRAINER' } })
  })

  it('approving keeps a real payment date if there is one', async () => {
    const paidAt = new Date('2026-01-01')
    m.profileFindUnique.mockResolvedValue(profile('PENDING', paidAt))
    await changeTrainerStatus('SUPER_ADMIN', 'u1', 'APPROVE')
    expect(m.profileUpdate.mock.calls[0]![0].data.paidAt).toBe(paidAt)
  })

  it('a team member cannot approve, even past the screen', async () => {
    m.profileFindUnique.mockResolvedValue(profile('PENDING', null))
    await expect(changeTrainerStatus('ADMIN', 'u1', 'APPROVE')).rejects.toMatchObject({ statusCode: 403 })
    expect(m.transaction).not.toHaveBeenCalled()
  })

  it('a team member can still suspend and reject', async () => {
    m.profileFindUnique.mockResolvedValue(profile('APPROVED'))
    await expect(changeTrainerStatus('ADMIN', 'u1', 'SUSPEND')).resolves.toMatchObject({ status: 'SUSPENDED' })
  })

  it.each([
    ['APPROVE', 'APPROVED'],
    ['APPROVE', 'SUSPENDED'],
    ['SUSPEND', 'PENDING'],
    ['REJECT', 'APPROVED'],
    ['REINSTATE', 'APPROVED'],
  ] as const)('refuses to %s someone who is %s', async (action, status) => {
    m.profileFindUnique.mockResolvedValue(profile(status))
    await expect(changeTrainerStatus('SUPER_ADMIN', 'u1', action)).rejects.toMatchObject({ errorCode: 'TRAINER_STATUS_CONFLICT_409' })
    expect(m.transaction).not.toHaveBeenCalled()
  })
})

describe('recordAdminAction', () => {
  it('never throws: the action it describes has already happened', async () => {
    m.auditCreate.mockRejectedValue(new Error('table missing'))
    await expect(
      recordAdminAction({ userId: 'u1' }, { action: 'X', targetType: 'USER', summary: 'x' }),
    ).resolves.toBeUndefined()
  })
})

describe('dismissReports', () => {
  it('says so when there was nothing to dismiss', async () => {
    m.reportDeleteMany.mockResolvedValue({ count: 0 })
    await expect(dismissReports('p1')).rejects.toMatchObject({ statusCode: 404 })
  })
})
