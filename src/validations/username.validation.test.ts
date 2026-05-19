import { describe, expect, it } from 'vitest'
import { usernameFieldSchema, usernameLookupSchema } from './username.validation.js'

describe('usernameFieldSchema', () => {
  it('accepts valid usernames without dots', () => {
    expect(usernameFieldSchema.safeParse('atto1').success).toBe(true)
    expect(usernameFieldSchema.safeParse('user_name').success).toBe(true)
  })

  it('rejects dots', () => {
    expect(usernameFieldSchema.safeParse('silsil.s.').success).toBe(false)
    expect(usernameFieldSchema.safeParse('a.b').success).toBe(false)
  })
})

describe('usernameLookupSchema', () => {
  it('allows dots for legacy profile URLs', () => {
    expect(usernameLookupSchema.safeParse('silsil.s.').success).toBe(true)
  })
})
