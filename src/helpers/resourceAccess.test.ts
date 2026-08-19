import { describe, expect, it } from 'vitest'
import { assertCanAccessDocumentOwner } from './resourceAccess.js'

/**
 * These assertions describe code that actually runs: both
 * `me.controller.deleteMyDocument` and
 * `documents.service.updateDocumentOriginalName` delegate here. The earlier
 * version of this suite asserted an admin rule the helper had never been wired
 * up to enforce — the helper was unreferenced, and both call sites did their own
 * owner-only check inline.
 */
describe('assertCanAccessDocumentOwner', () => {
  it('allows the document owner', async () => {
    await expect(
      assertCanAccessDocumentOwner('ATHLETE', 'u1', 'u1'),
    ).resolves.toBeUndefined()
  })

  it('rejects an unrelated athlete', async () => {
    await expect(
      assertCanAccessDocumentOwner('ATHLETE', 'u2', 'u1'),
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('rejects a trainer who does not own the document', async () => {
    await expect(
      assertCanAccessDocumentOwner('TRAINER', 'coach1', 'u1'),
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('allows ADMIN', async () => {
    await expect(
      assertCanAccessDocumentOwner('ADMIN', 'admin1', 'u1'),
    ).resolves.toBeUndefined()
  })

  it('allows SUPER_ADMIN', async () => {
    await expect(
      assertCanAccessDocumentOwner('SUPER_ADMIN', 'admin1', 'u1'),
    ).resolves.toBeUndefined()
  })

  it('reports 404 rather than 403 so it cannot confirm the document exists', async () => {
    await expect(
      assertCanAccessDocumentOwner('ATHLETE', 'u2', 'u1'),
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'DOCUMENT_NOT_FOUND_404' })
  })
})
