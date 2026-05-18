import { env } from '../config/env.js'

const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/$/, '')
}

export function isLocalDevPushOrigin(origin: string | null | undefined): boolean {
  if (!origin?.trim()) return false
  try {
    const host = new URL(normalizeOrigin(origin)).hostname.toLowerCase()
    return LOCAL_DEV_HOSTS.has(host)
  } catch {
    return false
  }
}

export function allowedFrontendOrigins(): string[] {
  return env.FRONTEND_URL.split(',')
    .map((o) => normalizeOrigin(o))
    .filter(Boolean)
}

/** Whether this browser origin may register web push against this API deployment. */
export function isPushRegistrationOriginAllowed(origin: string | null | undefined): boolean {
  if (!origin?.trim()) {
    return env.NODE_ENV !== 'production'
  }

  const normalized = normalizeOrigin(origin)
  if (isLocalDevPushOrigin(normalized)) {
    return env.NODE_ENV !== 'production'
  }

  return allowedFrontendOrigins().includes(normalized)
}

/** Subscriptions eligible for delivery in the current API environment. */
export function isPushSubscriptionEligibleForSend(origin: string | null | undefined): boolean {
  if (!origin?.trim()) {
    return env.NODE_ENV !== 'production'
  }

  const normalized = normalizeOrigin(origin)
  if (isLocalDevPushOrigin(normalized)) {
    return false
  }

  if (env.NODE_ENV === 'production') {
    return allowedFrontendOrigins().includes(normalized)
  }

  return true
}
