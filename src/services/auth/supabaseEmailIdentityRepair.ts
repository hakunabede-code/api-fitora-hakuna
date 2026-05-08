/**
 * OAuth-first users whose password was set via the **Admin API** (`updateUserById`) may keep a single
 * `google` row in Auth; unlinking it fails with `single_identity_not_deletable`. Supabase documents
 * adding email/password by calling **`updateUser({ password })` as that user** — this helper does that.
 */

import { randomBytes } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { env } from '../../config/env.js'
import logger from '../../config/logger.js'
import { supabaseAdmin } from '../../config/supabase.js'

/** GoTrue returns this when `updateUser({ password })` matches the current password (link step no-ops). */
export function looksLikeSupabaseUnchangedPasswordRejection(message: string | undefined): boolean {
  if (!message) return false
  const m = message.toLowerCase()
  return (
    (m.includes('different') && m.includes('old')) ||
    m.includes('same as') ||
    m.includes('unchanged')
  )
}

function generateTempPasswordForRotation(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%'
  const buf = randomBytes(28)
  let s = 'Aa1!' // satisfy typical min length + char-class rules
  for (let i = 0; i < 28; i++) s += chars[buf[i]! % chars.length]
  return s
}

function hasEmailProviderIdentity(identities: unknown): boolean {
  if (!Array.isArray(identities)) return false
  return identities.some((row) => {
    if (!row || typeof row !== 'object') return false
    const provider = (row as { provider?: unknown }).provider
    return typeof provider === 'string' && provider === 'email'
  })
}

async function verifyEmailIdentityLinked(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId)
  if (error || !data?.user) {
    logger.warn({ userId, err: error?.message }, 'Email-identity repair: verify step could not load auth user')
    return false
  }

  if (hasEmailProviderIdentity(data.user.identities)) {
    return true
  }

  const metaProviders = data.user.app_metadata?.providers
  if (Array.isArray(metaProviders) && metaProviders.some((p) => p === 'email')) {
    return true
  }
  return false
}

async function linkIdentityViaPasswordRotation(
  client: SupabaseClient,
  desiredPassword: string,
  userId?: string,
): Promise<boolean> {
  const temp = generateTempPasswordForRotation()
  const { error: tempErr } = await client.auth.updateUser({ password: temp })
  if (tempErr) {
    logger.warn({ err: tempErr.message, userId }, 'Email-identity repair: temporary password step failed')
    return false
  }

  const { error: restoreErr } = await client.auth.updateUser({ password: desiredPassword })
  if (!restoreErr) {
    if (!userId) {
      logger.info({}, 'Email-identity repair: linked identity via temporary password rotation')
      return true
    }

    const linked = await verifyEmailIdentityLinked(userId)
    if (linked) {
      logger.info({ userId }, 'Email-identity repair: linked identity via temporary password rotation')
      return true
    }

    logger.warn(
      { userId },
      'Email-identity repair: rotation succeeded but email provider still missing',
    )
    return false
  }

  if (userId) {
    const { error: adminErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password: desiredPassword,
    })
    if (!adminErr) {
      logger.warn(
        { userId, clientErr: restoreErr.message },
        'Email-identity repair: restored original password via admin after client restore failed',
      )
      return false
    }
    logger.error(
      { userId, clientErr: restoreErr.message, adminErr: adminErr.message },
      'Email-identity repair: user may have unexpected password — restore failed after temp rotation',
    )
    return false
  }

  logger.error(
    { clientErr: restoreErr.message },
    'Email-identity repair: client restore failed and no userId for admin rollback',
  )
  return false
}

export async function tryLinkEmailIdentityWithClientUpdatePassword(params: {
  accessToken: string
  refreshToken: string
  password: string
  /** Used to restore password via admin API if authenticated `updateUser` restore fails after a temp rotation. */
  userId?: string
}): Promise<boolean> {
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })

  const desired = params.password.trim()

  const { error: sessErr } = await client.auth.setSession({
    access_token: params.accessToken,
    refresh_token: params.refreshToken,
  })
  if (sessErr) {
    logger.warn(
      { err: sessErr.message },
      'Email-identity repair: setSession failed before updateUser',
    )
    return false
  }

  const { error: upErr } = await client.auth.updateUser({ password: desired })
  if (!upErr) {
    if (!params.userId) {
      logger.info({}, 'Email-identity repair: ran authenticated updateUser after password ops')
      return true
    }

    const linked = await verifyEmailIdentityLinked(params.userId)
    if (linked) {
      logger.info({ userId: params.userId }, 'Email-identity repair: ran authenticated updateUser after password ops')
      return true
    }

    logger.warn(
      { userId: params.userId },
      'Email-identity repair: updateUser succeeded but email provider still missing; forcing rotation',
    )
    return linkIdentityViaPasswordRotation(client, desired, params.userId)
  }

  if (looksLikeSupabaseUnchangedPasswordRejection(upErr.message)) {
    logger.info({}, 'Email-identity repair: repeating update as temp password rotation (unchanged-password rejection)')
    return linkIdentityViaPasswordRotation(client, desired, params.userId)
  }

  logger.warn({ err: upErr.message }, 'Email-identity repair: authenticated updateUser(password) skipped')
  return false
}
