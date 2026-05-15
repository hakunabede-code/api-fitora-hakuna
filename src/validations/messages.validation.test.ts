import { describe, expect, it } from 'vitest'
import {
  createMessageBodySchema,
  listMessagesQuerySchema,
} from './messages.validation.js'

describe('listMessagesQuerySchema', () => {
  it('accepts roomId with limit and before cursor', () => {
    const parsed = listMessagesQuerySchema.parse({
      roomId: 'fitora-community',
      limit: '40',
      before: 'msg-cursor-id-123456789012',
    })
    expect(parsed).toEqual({
      roomId: 'fitora-community',
      limit: 40,
      before: 'msg-cursor-id-123456789012',
    })
  })

  it('defaults limit to 50', () => {
    const parsed = listMessagesQuerySchema.parse({ roomId: 'dm-abc' })
    expect(parsed.limit).toBe(50)
    expect(parsed.before).toBeUndefined()
  })
})

describe('createMessageBodySchema', () => {
  it('accepts text-only messages', () => {
    const parsed = createMessageBodySchema.parse({
      roomId: 'fitora-community',
      content: 'Hello',
    })
    expect(parsed.content).toBe('Hello')
  })

  it('accepts image-only messages', () => {
    const parsed = createMessageBodySchema.parse({
      roomId: 'fitora-community',
      imageUrl: 'https://example.com/a.webp',
    })
    expect(parsed.imageUrl).toBe('https://example.com/a.webp')
  })

  it('rejects empty and text+image payloads', () => {
    expect(() =>
      createMessageBodySchema.parse({ roomId: 'fitora-community' }),
    ).toThrow()
    expect(() =>
      createMessageBodySchema.parse({
        roomId: 'fitora-community',
        content: 'Hi',
        imageUrl: 'https://example.com/a.webp',
      }),
    ).toThrow()
  })
})
