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
    NODE_ENV: 'production',
    FRONTEND_URL: 'https://app.example.com',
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
    findMany.mockResolvedValue([])
    const { savePushSubscription } = await import('./push.service.js')
    await savePushSubscription(
      'user-1',
      {
        endpoint: 'https://push.example/sub',
        keys: { p256dh: 'p', auth: 'a' },
      },
      'https://app.example.com',
    )
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { endpoint: 'https://push.example/sub' },
        create: expect.objectContaining({ userId: 'user-1', origin: 'https://app.example.com' }),
      }),
    )
  })

  it('savePushSubscription rejects localhost origin in production', async () => {
    const { savePushSubscription } = await import('./push.service.js')
    await expect(
      savePushSubscription(
        'user-1',
        {
          endpoint: 'https://push.example/local',
          keys: { p256dh: 'p', auth: 'a' },
        },
        'http://localhost:3000',
      ),
    ).rejects.toMatchObject({ errorCode: 'PUSH_ORIGIN_FORBIDDEN_403' })
    expect(upsert).not.toHaveBeenCalled()
  })

  it('sendWebPushToUser sends JSON payload to each subscription', async () => {
    findMany.mockResolvedValue([
      {
        id: 'sub-1',
        endpoint: 'https://push.example/1',
        p256dh: 'p1',
        auth: 'a1',
        origin: 'https://app.example.com',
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

  it('sendWebPushToUser skips localhost subscriptions in production', async () => {
    findMany.mockResolvedValue([
      {
        id: 'sub-local',
        endpoint: 'https://push.example/local',
        p256dh: 'p',
        auth: 'a',
        origin: 'http://localhost:3000',
      },
      {
        id: 'sub-prod',
        endpoint: 'https://push.example/prod',
        p256dh: 'p2',
        auth: 'a2',
        origin: 'https://app.example.com',
      },
    ])
    sendNotification.mockResolvedValue(undefined)

    const { sendWebPushToUser } = await import('./push.service.js')
    const result = await sendWebPushToUser('user-1', { title: 'T', body: 'B' })

    expect(result).toEqual({ sent: 1, failed: 0 })
    expect(sendNotification).toHaveBeenCalledTimes(1)
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: 'https://push.example/prod' }),
      expect.any(String),
    )
  })

  it('sendWebPushToUser removes expired subscriptions (410)', async () => {
    findMany.mockResolvedValue([
      {
        id: 'sub-stale',
        endpoint: 'https://push.example/stale',
        p256dh: 'p',
        auth: 'a',
        origin: 'https://app.example.com',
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
