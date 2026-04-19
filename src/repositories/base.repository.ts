/**
 * Single access point to the underlying DB client for repositories only.
 * Services and controllers must not import `config/db` — use repository modules instead.
 */
import prisma from '../config/db.js'

export { prisma as db }
export { prisma as prismaClient }

/**
 * Optional base for custom repository classes. Thin delegates (`export const x = db.x`)
 * remain the default; extend this when you need shared instance methods.
 */
export abstract class BaseRepository {
  protected readonly client = prisma
}

type HasUpdateWhereData = {
  update: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<unknown>
}

/** Soft-delete by setting `deletedAt` (models that expose Prisma `update`). */
export async function softDeleteByDeletedAt(
  delegate: HasUpdateWhereData,
  where: Record<string, unknown>,
): Promise<unknown> {
  return delegate.update({
    where,
    data: { deletedAt: new Date() },
  })
}
