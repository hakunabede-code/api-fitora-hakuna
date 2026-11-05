import { Prisma } from '@prisma/client'
import { db } from '../repositories/base.repository.js'
import { AppError } from '../errors/AppError.js'

/** Report a member's profile. Reporting twice is not an error: the first report stands. */
export async function reportUser(
  targetUserId: string,
  reporterUserId: string,
  data: { category: string; details?: string | null },
): Promise<{ status: 'recorded' | 'duplicate' }> {
  if (targetUserId === reporterUserId) {
    throw new AppError('You cannot report yourself', 400, 'INVALID_REPORT_400')
  }
  const target = await db.user.findUnique({
    where: { userId: targetUserId },
    select: { deletedAt: true },
  })
  if (!target || target.deletedAt) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }
  try {
    await db.userReport.create({
      data: {
        reportedUserId: targetUserId,
        reporterUserId,
        category: data.category,
        details: data.details?.trim() || null,
      },
    })
    return { status: 'recorded' }
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return { status: 'duplicate' }
    }
    throw err
  }
}
