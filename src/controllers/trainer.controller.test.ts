import { describe, expect, it, vi, beforeEach } from 'vitest'
import { AppError } from '../errors/AppError.js'

/**
 * Guards the P0 payment gate: without `TRAINER_PAYMENTS_ENABLED=true` the
 * endpoint must throw 501, no matter what the service would do. This is the
 * anti-regression for the audit-critical "any verified user can self-activate
 * as TRAINER" finding.
 */

const completePaymentMock = vi.fn()

vi.mock('../services/trainer.service.js', () => ({
  applyAsTrainer: vi.fn(),
  updatePendingTrainerApplication: vi.fn(),
  getMyTrainerProfile: vi.fn(),
  updateApprovedTrainerProfile: vi.fn(),
  completePayment: (...args: unknown[]) => completePaymentMock(...args),
}))

const envMock = { TRAINER_PAYMENTS_ENABLED: false }

vi.mock('../config/env.js', () => ({
  get env() {
    return envMock
  },
}))

vi.mock('../helpers/response.js', () => ({
  response: (_c: unknown, statusCode: number, message: string, data?: unknown) => ({
    statusCode,
    message,
    data,
  }),
}))

const { payment } = await import('./trainer.controller.js')

type FakeContext = {
  get: (key: string) => unknown
}

function fakeContext(userId = 'user-1'): FakeContext {
  return {
    get: (key: string) => (key === 'user' ? { userId } : undefined),
  }
}

describe('trainer.controller — payment gate', () => {
  beforeEach(() => {
    completePaymentMock.mockReset()
    envMock.TRAINER_PAYMENTS_ENABLED = false
  })

  it('throws 501 TRAINER_PAYMENTS_NOT_IMPLEMENTED_501 when flag is off', async () => {
    envMock.TRAINER_PAYMENTS_ENABLED = false

    await expect(
      payment(fakeContext() as unknown as Parameters<typeof payment>[0]),
    ).rejects.toMatchObject({
      statusCode: 501,
      errorCode: 'TRAINER_PAYMENTS_NOT_IMPLEMENTED_501',
    })

    expect(completePaymentMock).not.toHaveBeenCalled()
  })

  it('throws AppError (not a plain Error) so the global handler renders the envelope', async () => {
    envMock.TRAINER_PAYMENTS_ENABLED = false

    await expect(
      payment(fakeContext() as unknown as Parameters<typeof payment>[0]),
    ).rejects.toBeInstanceOf(AppError)
  })

  it('calls trainerService.completePayment with the caller userId when flag is on', async () => {
    envMock.TRAINER_PAYMENTS_ENABLED = true
    completePaymentMock.mockResolvedValue({ id: 'profile-1', status: 'APPROVED' })

    await payment(fakeContext('user-42') as unknown as Parameters<typeof payment>[0])

    expect(completePaymentMock).toHaveBeenCalledTimes(1)
    expect(completePaymentMock).toHaveBeenCalledWith('user-42')
  })
})
