import { db } from '../repositories/base.repository.js'
import logger from '../config/logger.js'

export type AuditActor = { userId: string; username?: string | null }

export type AuditTargetType = 'USER' | 'POST' | 'TRAINER' | 'CHALLENGE' | 'MEETUP'

/**
 * Record a backoffice action. Runs after the action has succeeded and never
 * throws: telling an admin "failed" about something that actually happened
 * would be worse than one missing line in the log.
 *
 * Summaries name accounts by username only. No emails, passwords or post text.
 */
export async function recordAdminAction(
  actor: AuditActor,
  entry: { action: string; targetType: AuditTargetType; targetId?: string; summary: string },
): Promise<void> {
  try {
    await db.adminAuditLog.create({
      data: {
        actorUserId: actor.userId,
        actorUsername: actor.username ?? null,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        summary: entry.summary.slice(0, 500),
      },
    })
  } catch (err) {
    logger.error({ err, action: entry.action, targetId: entry.targetId }, 'admin audit write failed')
  }
}

export async function listAdminActions(query: { page: number; limit: number; targetType?: AuditTargetType }) {
  const { page, limit, targetType } = query
  const where = targetType ? { targetType } : {}
  const [items, total] = await Promise.all([
    db.adminAuditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.adminAuditLog.count({ where }),
  ])
  return { items, total, page, limit }
}
