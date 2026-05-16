import crypto from 'node:crypto'
import { supabase, supabaseAdmin } from '../../config/supabase.js'
import { resend } from '../../config/resend.js'
import { AppError } from '../../errors/AppError.js'
import { supabaseFailureDetail } from '../../errors/supabaseAuthErrorMap.js'
import { env } from '../../config/env.js'
import logger from '../../config/logger.js'
import { storeEmailVerifyOtp, verifyAndConsumeEmailOtp } from '../../redis/emailVerifyOtp.js'
import { findAuthUserByEmail } from './authUserLookup.js'
import { sendEmailVerifyOtpEmail } from '../email/emailVerifyOtp.email.js'
import { userRepository } from '../../repositories/user.repository.js'
import { scheduleBackground } from '../../helpers/scheduleBackground.js'

async function supabaseResendSignup(emailNorm: string): Promise<boolean> {
  const { error } = await supabase.auth.resend({ type: 'signup', email: emailNorm })
  if (error) {
    logger.warn(
      { email: emailNorm, supabaseError: error.message, status: error.status, code: error.code },
      'Supabase resend verification failed',
    )
    return false
  }
  return true
}

/**
 * Resend signup confirmation: prefers Resend OTP when configured + Redis works; otherwise Supabase built-in email.
 * Returns whether at least one channel reported success (caller maps to HTTP status).
 */
export const resendVerification = async (email: string): Promise<{ delivered: boolean }> => {
  const emailNorm = email.trim().toLowerCase()
  const from = env.FROM_EMAIL?.trim()

  if (resend && from) {
    const authUser = await findAuthUserByEmail(emailNorm)
    if (authUser && !authUser.email_confirmed_at) {
      const code = String(crypto.randomInt(100_000, 1_000_000))
      try {
        await storeEmailVerifyOtp(emailNorm, code)
      } catch {
        const delivered = await supabaseResendSignup(emailNorm)
        return { delivered }
      }
      const dbUser = await userRepository.findUnique({
        where: { userId: authUser.id },
        select: { name: true },
      })
      const to = authUser.email ?? emailNorm
      const recipientName = dbUser?.name ?? null
      scheduleBackground('verify-otp-email', async () => {
        const sent = await sendEmailVerifyOtpEmail({
          to,
          recipientName,
          code,
          teamName: env.EMAIL_OTP_BRAND_NAME,
        })
        if (!sent) {
          await supabaseResendSignup(emailNorm)
        }
      })
      return { delivered: true }
    }
  }

  const delivered = await supabaseResendSignup(emailNorm)
  return { delivered }
}

export const verifyEmailWithOtp = async (email: string, code: string) => {
  const emailNorm = email.trim().toLowerCase()
  const ok = await verifyAndConsumeEmailOtp(emailNorm, code)
  if (!ok) {
    throw new AppError('Invalid or expired verification code', 400, 'INVALID_OTP_400')
  }
  const authUser = await findAuthUserByEmail(emailNorm)
  if (!authUser) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }
  if (authUser.email_confirmed_at) {
    return { alreadyVerified: true as const }
  }
  const { error } = await supabaseAdmin.auth.admin.updateUserById(authUser.id, {
    email_confirm: true,
  })
  if (error) {
    logger.error({ supabaseError: error.message, userId: authUser.id }, 'Supabase email confirm failed')
    throw new AppError(
      supabaseFailureDetail('Email verification failed', error.message),
      400,
      'VERIFY_FAILED_400',
    )
  }
  return { alreadyVerified: false as const }
}
