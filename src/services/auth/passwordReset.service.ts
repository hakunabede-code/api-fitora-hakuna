import { supabase, supabaseAdmin } from '../../config/supabase.js'
import { resend } from '../../config/resend.js'
import { AppError } from '../../errors/AppError.js'
import {
  supabaseFailureDetail,
  throwMappedSupabaseClientAuthError,
} from '../../errors/supabaseAuthErrorMap.js'
import { env } from '../../config/env.js'
import { resolvePublicWebBaseForEmailLinks } from '../../helpers/frontendOrigin.js'
import logger from '../../config/logger.js'
import {
  consumePasswordResetToken,
  generatePasswordResetRawToken,
  storePasswordResetToken,
} from '../../redis/passwordResetToken.js'
import { findAuthUserByEmail } from './authUserLookup.js'
import { sendAccountInviteEmail } from '../email/accountInvite.email.js'
import { sendPasswordResetLinkEmail } from '../email/passwordReset.email.js'
import { userRepository } from '../../repositories/user.repository.js'
import { describeUserAgent } from '../../helpers/clientDevice.js'
import { scheduleBackground } from '../../helpers/scheduleBackground.js'
import { buildGeneratedUsername } from './username.js'

/**
 * Supabase Auth email (SMTP + “Reset password” template in dashboard). Same delivery as Forgot password.
 * Used for OAuth-only users enabling password login (recovery link opens `/reset-password`).
 */
export async function sendPasswordRecoveryEmailViaSupabase(
  emailNorm: string,
  opts?: { requestOrigin?: string },
): Promise<void> {
  const base = resolvePublicWebBaseForEmailLinks({ requestOrigin: opts?.requestOrigin })
  const redirectTo = `${base}/reset-password`
  const { error } = await supabase.auth.resetPasswordForEmail(emailNorm, {
    redirectTo,
  })
  if (error) {
    logger.warn(
      {
        email: emailNorm,
        redirectTo,
        supabaseError: error.message,
        status: error.status,
        code: error.code,
      },
      'Supabase reset-password email failed',
    )
    throwMappedSupabaseClientAuthError(error.message, {
      redirectUrl: redirectTo,
      supabaseStatus: error.status,
      supabaseCode: typeof (error as { code?: string }).code === 'string' ? (error as { code: string }).code : undefined,
    })
    throw new AppError(
      supabaseFailureDetail('Could not send password reset email', error.message),
      503,
      'EMAIL_RESET_FAILED_503',
    )
  }
}

async function forgotPasswordViaSupabase(
  emailNorm: string,
  opts?: { requestOrigin?: string },
): Promise<void> {
  await sendPasswordRecoveryEmailViaSupabase(emailNorm, opts)
}

export const forgotPassword = async (
  email: string,
  opts?: { requestOrigin?: string; userAgent?: string },
): Promise<void> => {
  const emailNorm = email.trim().toLowerCase()
  const from = env.FROM_EMAIL?.trim()

  if (resend && from) {
    const authUser = await findAuthUserByEmail(emailNorm)
    if (!authUser) {
      return
    }
    const raw = generatePasswordResetRawToken()
    try {
      await storePasswordResetToken(raw, authUser.id)
    } catch {
      await forgotPasswordViaSupabase(emailNorm, opts)
      return
    }
    const dbUser = await userRepository.findUnique({
      where: { userId: authUser.id },
      select: { name: true },
    })
    const base = resolvePublicWebBaseForEmailLinks({ requestOrigin: opts?.requestOrigin })
    const resetUrl = `${base}/reset-password?token=${raw}`
    const when = new Date()
    const deviceLabel = describeUserAgent(opts?.userAgent)
    const to = authUser.email ?? emailNorm
    const recipientName = dbUser?.name ?? null
    scheduleBackground('password-reset-email', async () => {
      const sent = await sendPasswordResetLinkEmail({
        to,
        recipientName,
        resetUrl,
        teamName: env.EMAIL_SECURITY_TEAM_NAME,
        when,
        deviceLabel,
      })
      if (!sent) {
        await forgotPasswordViaSupabase(emailNorm, opts)
      }
    })
    return
  }

  await forgotPasswordViaSupabase(emailNorm, opts)
}

/**
 * Welcome email for an account staff created, with a link to choose a password.
 * Awaited, unlike a forgotten-password email, so the admin can be told if it failed.
 * No request origin: the link goes to the member app, not the admin site.
 */
export async function sendAccountInvite(email: string, userId: string, recipientName: string | null): Promise<void> {
  const emailNorm = email.trim().toLowerCase()
  if (resend && env.FROM_EMAIL?.trim()) {
    const raw = generatePasswordResetRawToken()
    await storePasswordResetToken(raw, userId, env.ACCOUNT_INVITE_TTL_SEC)
    const inviteUrl = `${resolvePublicWebBaseForEmailLinks()}/reset-password?token=${raw}`
    const sent = await sendAccountInviteEmail({ to: email, recipientName, inviteUrl, teamName: env.EMAIL_SECURITY_TEAM_NAME })
    if (sent) return
  }
  await forgotPasswordViaSupabase(emailNorm)
}

export const resetPasswordWithToken = async (token: string, newPassword: string) => {
  const userId = await consumePasswordResetToken(token.trim())
  if (!userId) {
    throw new AppError('Invalid or expired reset link', 400, 'RESET_TOKEN_INVALID_400')
  }
  const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    password: newPassword,
  })
  if (error) {
    logger.error({ supabaseError: error.message, userId }, 'Supabase password reset updateUserById failed')
    throw new AppError(
      supabaseFailureDetail('Password reset failed', error.message),
      400,
      'RESET_FAILED_400',
    )
  }

  const now = new Date()
  await userRepository.upsert({
    where: { userId },
    create: {
      userId,
      type: 'ATHLETE',
      status: 'ACTIVE',
      username: buildGeneratedUsername(userId),
      lastPasswordChangeAt: now,
    },
    update: { lastPasswordChangeAt: now },
  })
}
