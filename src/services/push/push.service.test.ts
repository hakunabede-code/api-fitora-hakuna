import { beforeEach, describe, expect, it, vi } from 'vitest'

const sendNotification = vi.fn()
const setVapidDetails = vi.fn()

vi.mock('web-push', () => ({
  default: {
    setVapidDetails,
    sendNotification,
  },
}))

const findMany = vi.fn()
const upsert = vi.fn()
const deleteMany = vi.fn()
const deleteSub = vi.fn()

vi.mock('../../config/db.js', () => ({
  default: {
    pushSubscription: {
      findMany,
      upsert,
      deleteMany,
      delete: deleteSub,
    },
  },
}))

vi.mock('../../config/env.js', () => ({
  env: {
    VAPID_PUBLIC_KEY: 'test-public',
    VAPID_PRIVATE_KEY: 'test-private',
    VAPID_SUBJECT: 'mailto:push@test.local',
  },
}))

vi.mock('../../config/logger.js', () => ({
  default: {
    warn: vi.fn(),
  },
}))

describe('push.service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('isWebPushConfigured returns true when VAPID env is set', async () => {
    const { isWebPushConfigured } = await import('./push.service.js')
    expect(isWebPushConfigured()).toBe(true)
    expect(setVapidDetails).toHaveBeenCalledWith(
      'mailto:push@test.local',
      'test-public',
      'test-private',
    )
  })

  it('savePushSubscription upserts endpoint for user', async () => {
    const { savePushSubscription } = await import('./push.service.js')
    await savePushSubscription('user-1', {
      endpoint: 'https://push.example/sub',
      keys: { p256dh: 'p', auth: 'a' },
    })
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { endpoint: 'https://push.example/sub' },
        create: expect.objectContaining({ userId: 'user-1' }),
      }),
    )
  })

  it('sendWebPushToUser sends JSON payload to each subscription', async () => {
    findMany.mockResolvedValue([
      {
        id: 'sub-1',
        endpoint: 'https://push.example/1',
        p256dh: 'p1',
        auth: 'a1',
      },
    ])
    sendNotification.mockResolvedValue(undefined)

    const { sendWebPushToUser } = await import('./push.service.js')
    const result = await sendWebPushToUser('user-1', {
      title: 'Hello',
      body: 'World',
      url: '/chat/dm-abc',
    })

    expect(result).toEqual({ sent: 1, failed: 0 })
    expect(sendNotification).toHaveBeenCalledWith(
      {
        endpoint: 'https://push.example/1',
        keys: { p256dh: 'p1', auth: 'a1' },
      },
      JSON.stringify({
        title: 'Hello',
        body: 'World',
        url: '/chat/dm-abc',
      }),
    )
  })

  it('sendWebPushToUser removes expired subscriptions (410)', async () => {
    findMany.mockResolvedValue([
      {
        id: 'sub-stale',
        endpoint: 'https://push.example/stale',
        p256dh: 'p',
        auth: 'a',
      },
    ])
    sendNotification.mockRejectedValue({ statusCode: 410 })
    deleteSub.mockResolvedValue(undefined)

    const { sendWebPushToUser } = await import('./push.service.js')
    const result = await sendWebPushToUser('user-1', {
      title: 'T',
      body: 'B',
    })

    expect(result).toEqual({ sent: 0, failed: 1 })
    expect(deleteSub).toHaveBeenCalledWith({ where: { id: 'sub-stale' } })
  })
})
