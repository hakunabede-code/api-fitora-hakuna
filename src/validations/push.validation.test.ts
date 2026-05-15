import { describe, expect, it } from 'vitest'
import {
  pushSubscribeBodySchema,
  pushUnsubscribeBodySchema,
} from './push.validation.js'

describe('pushSubscribeBodySchema', () => {
  it('accepts a valid browser subscription payload', () => {
    const parsed = pushSubscribeBodySchema.parse({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: {
        p256dh: 'BNcRdreALRFXTkOOUHK1c',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
      expirationTime: null,
    })
    expect(parsed.endpoint).toContain('https://')
    expect(parsed.keys.p256dh).toBeTruthy()
  })

  it('rejects missing keys', () => {
    expect(() =>
      pushSubscribeBodySchema.parse({
        endpoint: 'https://example.com/push',
      }),
    ).toThrow()
  })
})

describe('pushUnsubscribeBodySchema', () => {
  it('requires endpoint url', () => {
    const parsed = pushUnsubscribeBodySchema.parse({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    })
    expect(parsed.endpoint).toContain('https://')
  })
})
