import type { UserType } from '@prisma/client'
import { AppError } from '../errors/AppError.js'

/**
 * Document access: owner, or platform admins.
 */
export async function assertCanAccessDocumentOwner(
  actorType: UserType,
  actorUserId: string,
  documentUserId: string,
): Promise<void> {
  if (documentUserId === actorUserId) return
  if (actorType === 'SUPER_ADMIN' || actorType === 'ADMIN') return
  throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND_404')
}
