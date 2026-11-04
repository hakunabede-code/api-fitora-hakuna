import type { UserType } from '@prisma/client'
import { env } from '../../config/env.js'
import logger from '../../config/logger.js'
import { supabaseAdmin } from '../../config/supabase.js'
import { AppError } from '../../errors/AppError.js'
import { registerRefreshTokenFingerprint } from '../../redis/refreshTokenRotation.js'

/**
 * Authenticator-app 2FA for staff, on top of Supabase Auth's TOTP factors.
 *
 * The admin site talks only to this API (its CSP pins that), so these calls go
 * to Supabase from here, as the signed-in user. Supabase itself refuses to add a
 * second factor unless the session already passed the first one.
 */

const AUTH_URL = `${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1`

async function callSupabaseAuth<T>(path: string, accessToken: string, body: object): Promise<{ ok: true; data: T } | { ok: false; status: number; code?: string }> {
  const res = await fetch(`${AUTH_URL}${path}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const json = (await res.json().catch(() => null)) as (T & { error_code?: string }) | null
  if (!res.ok || !json) {
    logger.warn({ path: path.replace(/factors\/[^/]+/, 'factors/:id'), status: res.status, code: json?.error_code }, 'Supabase MFA call failed')
    return { ok: false, status: res.status, code: json?.error_code }
  }
  return { ok: true, data: json }
}

async function listFactors(userId: string) {
  const { data, error } = await supabaseAdmin.auth.admin.mfa.listFactors({ userId })
  if (error) throw new AppError('Could not read 2FA status', 502, 'MFA_UNAVAILABLE_502')
  return data.factors
}

/** Whether this access token already passed 2FA. Only read after the token has been verified. */
export function accessTokenPassedMfa(accessToken: string): boolean {
  try {
    const part = accessToken.split('.')[1]
    if (!part) return false
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { aal?: string }
    return payload.aal === 'aal2'
  } catch {
    return false
  }
}

export async function getMfaStatus(userId: string, accessToken: string) {
  const factors = await listFactors(userId)
  return {
    required: env.REQUIRE_STAFF_MFA,
    enrolled: factors.some((f) => f.status === 'verified'),
    passed: accessTokenPassedMfa(accessToken),
  }
}

/** Starts setup: returns the QR code to scan. Nothing is switched on until `verifyMfaCode` succeeds. */
export async function enrollMfa(userId: string, accessToken: string) {
  const factors = await listFactors(userId)
  if (factors.some((f) => f.status === 'verified')) {
    throw new AppError('2FA is already set up on this account', 409, 'MFA_ALREADY_ENROLLED_409')
  }
  // A setup someone walked away from, otherwise it blocks starting again.
  await Promise.all(factors.map((f) => supabaseAdmin.auth.admin.mfa.deleteFactor({ id: f.id, userId })))

  const result = await callSupabaseAuth<{ id: string; totp: { qr_code: string; secret: string; uri: string } }>('/factors', accessToken, {
    factor_type: 'totp',
    friendly_name: 'Fitora admin',
  })
  if (!result.ok) throw new AppError('Could not start 2FA setup', 502, 'MFA_UNAVAILABLE_502')
  const { qr_code: qr, secret, uri } = result.data.totp
  return {
    qrCode: qr.startsWith('data:') ? qr : `data:image/svg+xml;utf8,${encodeURIComponent(qr)}`,
    secret,
    /** Opens the authenticator directly: a phone cannot scan its own screen. */
    uri,
  }
}

/** Checks a 6-digit code. Success returns a new session that counts as 2FA-passed. */
export async function verifyMfaCode(userId: string, accessToken: string, code: string) {
  const factors = await listFactors(userId)
  const factor = factors.find((f) => f.status === 'verified') ?? factors.at(-1)
  if (!factor) throw new AppError('Set up 2FA first', 409, 'MFA_NOT_ENROLLED_409')

  const challenge = await callSupabaseAuth<{ id: string }>(`/factors/${factor.id}/challenge`, accessToken, {})
  if (!challenge.ok) throw new AppError('Could not check the code', 502, 'MFA_UNAVAILABLE_502')

  const verified = await callSupabaseAuth<{ access_token: string; refresh_token: string }>(`/factors/${factor.id}/verify`, accessToken, {
    challenge_id: challenge.data.id,
    code,
  })
  if (!verified.ok) {
    if (verified.status >= 500) throw new AppError('Could not check the code', 502, 'MFA_UNAVAILABLE_502')
    throw new AppError('That code is not right. Try the current one.', 400, 'MFA_CODE_INVALID_400')
  }
  await registerRefreshTokenFingerprint(verified.data.refresh_token, userId)
  return { accessToken: verified.data.access_token, refreshToken: verified.data.refresh_token }
}

/** For someone who lost their phone: they set 2FA up again at next sign-in. **Super admin only.** */
export async function resetMfa(actorType: UserType, targetUserId: string) {
  if (actorType !== 'SUPER_ADMIN') {
    throw new AppError('Only super admins can do this', 403, 'FORBIDDEN_403')
  }
  const factors = await listFactors(targetUserId)
  const results = await Promise.all(factors.map((f) => supabaseAdmin.auth.admin.mfa.deleteFactor({ id: f.id, userId: targetUserId })))
  if (results.some((r) => r.error)) throw new AppError('Could not reset 2FA', 502, 'MFA_UNAVAILABLE_502')
  return { removed: factors.length }
}
