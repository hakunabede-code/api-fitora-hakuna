import type { UserType } from '@prisma/client'
import { AppError } from '../errors/AppError.js'

/**
 * Document access: the owner, or a platform admin.
 *
 * History worth keeping: this helper existed with the admin branch but was
 * called from nowhere, while both real call sites did their own **owner-only**
 * inline check. So the admin rule lived only in a test and had never actually
 * shipped. Admin access is now a deliberate product decision rather than
 * something inherited from unreferenced code, and both call sites delegate here
 * so the rule has exactly one definition.
 *
 * Scope note: documents include profile pictures and user uploads, so this
 * grants the backoffice read/rename/delete over them. The routes are under
 * `/me/documents/*`, meaning an admin reaches another user's document by id
 * through a "my documents" path — worth moving to explicit `/admin/*` routes if
 * the backoffice ever grows a real document browser.
 *
 * Throws 404 rather than 403 on purpose: a 403 would confirm the document
 * exists to someone who is not allowed to know that.
 */
export async function assertCanAccessDocumentOwner(
  actorType: UserType,
  actorUserId: string,
  documentUserId: string,
): Promise<void> {
  if (documentUserId === actorUserId) return
  if (actorType === 'ADMIN' || actorType === 'SUPER_ADMIN') return
  throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND_404')
}
