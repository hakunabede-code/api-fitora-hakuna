import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const findUnique = vi.fn()
const create = vi.fn()

vi.mock('../repositories/base.repository.js', () => ({
  db: {
    user: { findUnique: (...a: unknown[]) => findUnique(...a) },
    userReport: { create: (...a: unknown[]) => create(...a) },
  },
}))

const { reportUser } = await import('./userReports.service.js')

const ME = '11111111-1111-4111-8111-111111111111'
const THEM = '22222222-2222-4222-8222-222222222222'

describe('reportUser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findUnique.mockResolvedValue({ deletedAt: null })
    create.mockResolvedValue({})
  })

  it('records a report with trimmed details', async () => {
    await expect(reportUser(THEM, ME, { category: 'spam', details: '  fake coach  ' })).resolves.toEqual({ status: 'recorded' })
    expect(create.mock.calls[0]![0].data).toMatchObject({ reportedUserId: THEM, reporterUserId: ME, details: 'fake coach' })
  })

  it('stores blank details as null', async () => {
    await reportUser(THEM, ME, { category: 'spam', details: '   ' })
    expect(create.mock.calls[0]![0].data.details).toBeNull()
  })

  it('refuses reporting yourself, before touching the database', async () => {
    await expect(reportUser(ME, ME, { category: 'spam' })).rejects.toMatchObject({ statusCode: 400 })
    expect(findUnique).not.toHaveBeenCalled()
  })

  it.each([[null], [{ deletedAt: new Date() }]])('404s for a missing or deleted account', async (row) => {
    findUnique.mockResolvedValue(row)
    await expect(reportUser(THEM, ME, { category: 'spam' })).rejects.toMatchObject({ statusCode: 404 })
    expect(create).not.toHaveBeenCalled()
  })

  it('treats a second report from the same person as a duplicate, not an error', async () => {
    create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }))
    await expect(reportUser(THEM, ME, { category: 'spam' })).resolves.toEqual({ status: 'duplicate' })
  })

  it('does not swallow other database errors', async () => {
    create.mockRejectedValue(new Error('down'))
    await expect(reportUser(THEM, ME, { category: 'spam' })).rejects.toThrow('down')
  })
})
