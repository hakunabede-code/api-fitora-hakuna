import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Server broadcasts: delivered over REST, never thrown, never left lying around. */

const m = vi.hoisted(() => {
  const channel = { httpSend: vi.fn() }
  return {
    channel,
    channelFor: vi.fn(() => channel),
    removeChannel: vi.fn(async () => 'ok'),
    warn: vi.fn(),
  }
})

vi.mock('../config/supabase.js', () => ({
  supabase: { channel: m.channelFor, removeChannel: m.removeChannel },
}))
vi.mock('../config/logger.js', () => ({ default: { warn: m.warn } }))

const { broadcastRealtime } = await import('./realtimeBroadcast.js')

beforeEach(() => {
  vi.clearAllMocks()
  m.channel.httpSend.mockResolvedValue({ success: true })
})

describe('broadcastRealtime', () => {
  it('sends the event on the topic over REST', async () => {
    await expect(broadcastRealtime('user-events:u1', 'CHAT_ROOM_ACTIVITY', { roomId: 'r1' })).resolves.toBe(true)
    expect(m.channelFor).toHaveBeenCalledWith('user-events:u1')
    expect(m.channel.httpSend).toHaveBeenCalledWith('CHAT_ROOM_ACTIVITY', { roomId: 'r1' })
  })

  it('removes the channel afterwards, so the client does not keep one per topic', async () => {
    await broadcastRealtime('post:p1', 'POST_ENGAGEMENT_UPDATED', { likes: 1 })
    expect(m.removeChannel).toHaveBeenCalledWith(m.channel)
  })

  it('logs a failed send and carries on without throwing', async () => {
    m.channel.httpSend.mockRejectedValue(new Error('Too many requests'))
    await expect(broadcastRealtime('chat:room:r1', 'INSERT', { id: 'm1' })).resolves.toBe(false)
    expect(m.warn).toHaveBeenCalledWith(
      expect.objectContaining({ topic: 'chat:room:r1', event: 'INSERT', err: 'Too many requests' }),
      'realtime broadcast failed',
    )
    expect(m.removeChannel).toHaveBeenCalled()
  })

  it('sends an empty object when there is no payload, as REST requires one', async () => {
    await broadcastRealtime('user-events:u1', 'NOTIF_MESSAGE', undefined)
    expect(m.channel.httpSend).toHaveBeenCalledWith('NOTIF_MESSAGE', {})
  })
})
