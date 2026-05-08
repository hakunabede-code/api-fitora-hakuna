import { describe, expect, it } from 'vitest'
import { looksLikeSupabaseUnchangedPasswordRejection } from './supabaseEmailIdentityRepair.js'

describe('looksLikeSupabaseUnchangedPasswordRejection', () => {
  it('matches typical GoTrue wording', () => {
    expect(
      looksLikeSupabaseUnchangedPasswordRejection(
        'New password should be different from the old password.',
      ),
    ).toBe(true)
  })

  it('does not flag unrelated errors', () => {
    expect(looksLikeSupabaseUnchangedPasswordRejection('password is too weak')).toBe(false)
    expect(looksLikeSupabaseUnchangedPasswordRejection(undefined)).toBe(false)
    expect(looksLikeSupabaseUnchangedPasswordRejection('')).toBe(false)
  })
})
