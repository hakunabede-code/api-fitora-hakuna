import { describe, expect, it } from 'vitest'
import { notificationPreferencesPatchSchema } from './notifications.validation.js'

describe('notificationPreferencesPatchSchema', () => {
  it('accepts partial preference fields', () => {
    const parsed = notificationPreferencesPatchSchema.parse({ reactions: false })
    expect(parsed).toEqual({ reactions: false })
  })

  it('rejects empty body', () => {
    expect(() => notificationPreferencesPatchSchema.parse({})).toThrow()
  })
})
