import { describe, expect, it } from 'vitest'
import { assertCanAccessDocumentOwner } from './resourceAccess.js'

describe('assertCanAccessDocumentOwner', () => {
  it('allows the document owner', async () => {
    await expect(
      assertCanAccessDocumentOwner('ATHLETE', 'u1', 'u1'),
    ).resolves.toBeUndefined()
  })

  it('allows SUPER_ADMIN', async () => {
    await expect(
      assertCanAccessDocumentOwner('SUPER_ADMIN', 'admin1', 'u1'),
    ).resolves.toBeUndefined()
  })

  it('allows ADMIN', async () => {
    await expect(
      assertCanAccessDocumentOwner('ADMIN', 'admin1', 'u1'),
    ).resolves.toBeUndefined()
  })

  it('rejects other athletes', async () => {
    await expect(
      assertCanAccessDocumentOwner('ATHLETE', 'u2', 'u1'),
    ).rejects.toMatchObject({ statusCode: 404 })
  })
})
