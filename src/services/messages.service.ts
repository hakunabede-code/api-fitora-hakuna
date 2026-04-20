import { db } from '../repositories/base.repository.js'
import { invalidateAllEntityReadCaches } from './cacheInvalidation.service.js'

export async function listMessages(roomId: string, limit: number) {
  return db.message.findMany({
    where: { roomId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      user: { select: { userId: true, name: true, type: true } },
    },
  })
}

export async function createMessage(userId: string, roomId: string, content: string) {
  const row = await db.message.create({
    data: { userId, roomId, content },
    include: {
      user: { select: { userId: true, name: true, type: true } },
    },
  })
  await invalidateAllEntityReadCaches()
  return row
}
