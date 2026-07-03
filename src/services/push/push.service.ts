import webpush from 'web-push'
import { env } from '../../config/env.js'
import prisma from '../../config/db.js'
import logger from '../../config/logger.js'
import { AppError } from '../../errors/AppError.js'
import {
  isLocalDevPushOrigin,
  isPushRegistrationOriginAllowed,
  isPushSubscriptionEligibleForSend,
} from '../../helpers/pushOrigin.js'

let vapidApplied = false

function applyVapidIfNeeded(): boolean {
  const pub = env.VAPID_PUBLIC_KEY?.trim()
  const priv = env.VAPID_PRIVATE_KEY?.trim()
  const sub = env.VAPID_SUBJECT?.trim()
  if (!pub || !priv || !sub) return false
  if (!vapidApplied) {
    webpush.setVapidDetails(sub, pub, priv)
    vapidApplied = true
  }
  return true
}

export function isWebPushConfigured(): boolean {
  return applyVapidIfNeeded()
}

export async function savePushSubscription(
  userId: string,
  body: { endpoint: string; keys: { p256dh: string; auth: string } },
  requestOrigin?: string | null,
) {
  if (!applyVapidIfNeeded()) {
    throw new Error('WEB_PUSH_NOT_CONFIGURED')
  }

  const origin = requestOrigin?.trim() || null
  if (!isPushRegistrationOriginAllowed(origin)) {
    throw new AppError(
      'Web push cannot be registered from this site. Use the deployed app instead of localhost.',
      403,
      'PUSH_ORIGIN_FORBIDDEN_403',
    )
  }

  await prisma.pushSubscription.upsert({
    where: { endpoint: body.endpoint },
    create: {
      userId,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      origin,
    },
    update: {
      userId,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      origin,
    },
  })

  if (origin && !isLocalDevPushOrigin(origin)) {
    const stale = await prisma.pushSubscription.findMany({
      where: { userId },
      select: { id: true, endpoint: true, origin: true },
    })
    const removeIds = stale
      .filter((row) => row.endpoint !== body.endpoint && isLocalDevPushOrigin(row.origin))
      .map((row) => row.id)
    if (removeIds.length > 0) {
      await prisma.pushSubscription.deleteMany({ where: { id: { in: removeIds } } })
    }
  }
}

export async function removePushSubscription(userId: string, endpoint: string) {
  await prisma.pushSubscription.deleteMany({
    where: { userId, endpoint },
  })
}

export type WebPushPayload = {
  title: string
  body: string
  url?: string
  icon?: string
}

/**
 * Send a visible notification to every registered endpoint for the user.
 * Invalid/expired subscriptions are removed.
 */
export async function sendWebPushToUser(userId: string, payload: WebPushPayload) {
  if (!applyVapidIfNeeded()) {
    logger.warn({ userId }, 'sendWebPushToUser skipped — VAPID not configured')
    return { sent: 0, failed: 0 }
  }

  /**
   * Cap fan-out at the 25 most recent devices per user. A single user with
   * many browser tabs / installed apps was previously loading every row into
   * memory and sending web-push to all of them. LRU by `createdAt` keeps the
   * newest active devices; stale subscriptions expire naturally on 410 Gone.
   */
  const rows = await prisma.pushSubscription.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 25,
  })
  const eligible = rows.filter((row) => isPushSubscriptionEligibleForSend(row.origin))

  let sent = 0
  let failed = 0
  const body = JSON.stringify(payload)

  for (const row of eligible) {
    const subscription = {
      endpoint: row.endpoint,
      keys: { p256dh: row.p256dh, auth: row.auth },
    }
    try {
      await webpush.sendNotification(subscription, body)
      sent += 1
    } catch (err: unknown) {
      failed += 1
      const status = typeof err === 'object' && err !== null && 'statusCode' in err
        ? (err as { statusCode?: number }).statusCode
        : undefined
      if (status === 404 || status === 410) {
        await prisma.pushSubscription.delete({ where: { id: row.id } }).catch(() => {})
      }
      logger.warn({ err, userId, endpoint: row.endpoint }, 'web push send failed')
    }
  }

  return { sent, failed }
}
