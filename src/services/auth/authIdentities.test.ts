import { describe, expect, it } from 'vitest'
import {
  computeUnlinkGoogleNeedsPasswordConfirm,
  hasMinimumIdentitiesForUnlink,
} from './authIdentities.js'

describe('hasMinimumIdentitiesForUnlink', () => {
  it('is false when only google identity', () => {
    expect(hasMinimumIdentitiesForUnlink([{ provider: 'google' }])).toBe(false)
  })

  it('is true with google + email', () => {
    expect(hasMinimumIdentitiesForUnlink([{ provider: 'google' }, { provider: 'email' }])).toBe(true)
  })

  it('is false when empty', () => {
    expect(hasMinimumIdentitiesForUnlink([])).toBe(false)
    expect(hasMinimumIdentitiesForUnlink(null)).toBe(false)
  })
})

describe('computeUnlinkGoogleNeedsPasswordConfirm', () => {
  it('is true when google only, password on file, single identity', () => {
    expect(
      computeUnlinkGoogleNeedsPasswordConfirm({
        identities: [{ provider: 'google' }],
        lastPasswordChangeAt: new Date(),
        accessToken: null,
        appMetadataProviders: ['google'],
      }),
    ).toBe(true)
  })

  it('is false when google + email identities', () => {
    expect(
      computeUnlinkGoogleNeedsPasswordConfirm({
        identities: [{ provider: 'google' }, { provider: 'email' }],
        lastPasswordChangeAt: new Date(),
        accessToken: null,
        appMetadataProviders: ['google', 'email'],
      }),
    ).toBe(false)
  })

  it('is false without google', () => {
    expect(
      computeUnlinkGoogleNeedsPasswordConfirm({
        identities: [{ provider: 'email' }],
        lastPasswordChangeAt: new Date(),
        accessToken: null,
        appMetadataProviders: ['email'],
      }),
    ).toBe(false)
  })
})