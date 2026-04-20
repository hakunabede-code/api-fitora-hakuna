import { userRepository } from '../../repositories/user.repository.js'
import { profileRepository } from '../../repositories/profile.repository.js'
import { supabase, supabaseAdmin } from '../../config/supabase.js'
import { AppError } from '../../errors/AppError.js'
import { supabaseFailureDetail } from '../../errors/supabaseAuthErrorMap.js'
import { env } from '../../config/env.js'
import { resolvePublicWebBaseForEmailLinks } from '../../helpers/frontendOrigin.js'
import logger from '../../config/logger.js'
import { blacklistAccessToken } from '../../redis/accessTokenBlacklist.js'
import {
  finalizeRefreshRotation,
  registerRefreshTokenFingerprint,
} from '../../redis/refreshTokenRotation.js'
import {
  generatePasswordResetRawToken,
  storePasswordResetToken,
} from '../../redis/passwordResetToken.js'
import {
  hasGoogleIdentity,
  hasGoogleProvider,
  resolveHasPasswordLogin,
} from './authIdentities.js'
import { describeUserAgent } from '../../helpers/clientDevice.js'
import { sendPasswordChangeSecurityEmail } from '../../services/email/passwordChange.email.js'
import type { UserType, Gender, Race, State } from '@prisma/client'
import {
  type AuthUser,
  authTimestampToDate,
  formatUserResponse,
  userInclude,
} from './userPayload.js'
import { db } from '../../repositories/base.repository.js'

export const getMe = async (userId: string, opts?: { accessToken?: string }) => {
  const dbUser = await userRepository.findUnique({
    where: { userId },
    include: userInclude,
  })
  if (!dbUser) throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')

  const { data: { user: authUser } } = await supabaseAdmin.auth.admin.getUserById(userId)
  const email = authUser?.email ?? ''
  const nameFromAuth = (authUser?.user_metadata?.name as string) ?? null
  let name = dbUser.name ?? null
  if (!name && nameFromAuth) {
    await userRepository.update({
      where: { userId },
      data: { name: nameFromAuth },
    })
    name = nameFromAuth
  }
  const isEmailVerified = !!authUser?.email_confirmed_at

  const authUserFormatted: AuthUser = {
    userId: dbUser.userId,
    email,
    name,
    type: dbUser.type,
    status: dbUser.status,
    isEmailVerified,
    hasPasswordLogin: resolveHasPasswordLogin({
      identities: authUser?.identities,
      lastPasswordChangeAt: dbUser.lastPasswordChangeAt,
      accessToken: opts?.accessToken,
      appMetadataProviders: authUser?.app_metadata?.providers as string[] | undefined,
    }),
    hasGoogleLogin:
      hasGoogleIdentity(authUser?.identities) || hasGoogleProvider(authUser ?? {}),
    emailVerifiedAt: authTimestampToDate(authUser?.email_confirmed_at),
    lastLoginAt: authTimestampToDate(authUser?.last_sign_in_at),
    createdAt: dbUser.createdAt,
    updatedAt: dbUser.updatedAt,
    profile: dbUser.profile,
    documents: dbUser.documents,
    userGoal: dbUser.userGoal,
  }
  return formatUserResponse(authUserFormatted)
}

export const updateMe = async (userId: string, data: { name: string }) => {
  await userRepository.update({
    where: { userId },
    data: { name: data.name },
  })
  return getMe(userId)
}

export const updateProfile = async (
  userId: string,
  _userType: UserType,
  data: {
    phoneNumber?: string | null
    gender?: Gender | null
    race?: Race | null
    dateOfBirth?: string | null
    streetOne?: string | null
    streetTwo?: string | null
    postcode?: string | null
    city?: string | null
    state?: State | null
    username?: string | null
    bio?: string | null
    bodyWeightKg?: number | string | null
    weeklyDistanceKmGoal?: number | null
    dailyCalorieGoal?: number | null
  },
) => {
  if (data.username !== undefined && data.username !== null && data.username.trim() !== '') {
    const taken = await profileRepository.findFirst({
      where: { username: data.username.trim(), userId: { not: userId } },
    })
    if (taken) {
      throw new AppError('Username already taken', 409, 'DUPLICATE_USERNAME_409')
    }
  }

  const usernameVal =
    data.username === undefined ? undefined : data.username?.trim() || null
  const bioVal = data.bio === undefined ? undefined : data.bio
  const bodyWeightVal =
    data.bodyWeightKg === undefined
      ? undefined
      : data.bodyWeightKg === null
        ? null
        : data.bodyWeightKg

  await profileRepository.upsert({
    where: { userId },
    create: {
      userId,
      phoneNumber: data.phoneNumber,
      gender: data.gender,
      race: data.race,
      dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : data.dateOfBirth,
      streetOne: data.streetOne,
      streetTwo: data.streetTwo,
      postcode: data.postcode,
      city: data.city,
      state: data.state,
      username: usernameVal ?? null,
      bio: bioVal ?? null,
      bodyWeightKg: bodyWeightVal,
    },
    update: {
      phoneNumber: data.phoneNumber,
      gender: data.gender,
      race: data.race,
      dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : data.dateOfBirth,
      streetOne: data.streetOne,
      streetTwo: data.streetTwo,
      postcode: data.postcode,
      city: data.city,
      state: data.state,
      ...(usernameVal !== undefined ? { username: usernameVal } : {}),
      ...(bioVal !== undefined ? { bio: bioVal } : {}),
      ...(bodyWeightVal !== undefined ? { bodyWeightKg: bodyWeightVal } : {}),
    },
  })

  if (data.weeklyDistanceKmGoal !== undefined || data.dailyCalorieGoal !== undefined) {
    await db.userGoal.upsert({
      where: { userId },
      create: {
        userId,
        weeklyDistanceKm: data.weeklyDistanceKmGoal ?? null,
        dailyCalorieGoal: data.dailyCalorieGoal ?? null,
      },
      update: {
        ...(data.weeklyDistanceKmGoal !== undefined
          ? { weeklyDistanceKm: data.weeklyDistanceKmGoal }
          : {}),
        ...(data.dailyCalorieGoal !== undefined ? { dailyCalorieGoal: data.dailyCalorieGoal } : {}),
      },
    })
  }

  return getMe(userId)
}

export type ChangePasswordResult = {
  accessToken: string
  refreshToken: string
  othersSignedOut: boolean
  securityEmailSent: boolean
  securityEmailFailureReason?: string
}

export const changePassword = async (
  userId: string,
  currentPassword: string | undefined,
  newPassword: string,
  currentAccessToken: string,
  meta?: {
    userAgent?: string
    clientIp?: string
    currentRefreshToken?: string
    requestOrigin?: string
  },
): Promise<ChangePasswordResult> => {
  const { data: { user: authUser } } = await supabaseAdmin.auth.admin.getUserById(userId)
  if (!authUser?.email) throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')

  const dbUserRow = await userRepository.findUnique({
    where: { userId },
    select: { lastPasswordChangeAt: true, name: true },
  })

  const accountHasPassword = resolveHasPasswordLogin({
    identities: authUser.identities,
    lastPasswordChangeAt: dbUserRow?.lastPasswordChangeAt ?? null,
    accessToken: currentAccessToken,
    appMetadataProviders: authUser.app_metadata?.providers as string[] | undefined,
  })

  const cp = (currentPassword ?? '').trim()

  if (accountHasPassword && !cp) {
    throw new AppError('Current password is required', 400, 'CURRENT_PASSWORD_REQUIRED_400')
  }

  if (cp) {
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: authUser.email,
      password: cp,
    })
    if (signInError) {
      throw new AppError('Current password is incorrect', 401, 'CURRENT_PASSWORD_INCORRECT_401')
    }
    if (cp === newPassword.trim()) {
      throw new AppError(
        'New password must be different from your current password',
        400,
        'NEW_PASSWORD_SAME_AS_CURRENT_400',
      )
    }
  }

  let othersSignedOut = false
  const { error: signOutOthersErr } = await supabaseAdmin.auth.admin.signOut(currentAccessToken, 'others')
  if (signOutOthersErr) {
    logger.warn(
      { userId, err: signOutOthersErr.message },
      'signOut(scope=others) before password change failed — other sessions may stay active',
    )
  } else {
    othersSignedOut = true
  }

  const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    password: newPassword,
  })
  if (updateError) {
    logger.error({ supabaseError: updateError.message, userId }, 'Supabase password update failed')
    throw new AppError(
      supabaseFailureDetail('Password update failed', updateError.message),
      400,
      'UPDATE_FAILED_400',
    )
  }

  const now = new Date()
  await userRepository.update({
    where: { userId },
    data: { lastPasswordChangeAt: now },
  })

  const { data: newSessionWrap, error: newSessionErr } = await supabase.auth.signInWithPassword({
    email: authUser.email,
    password: newPassword,
  })
  if (newSessionErr || !newSessionWrap.session?.access_token) {
    logger.error(
      { userId, err: newSessionErr?.message },
      'signIn after password change failed — user must sign in manually',
    )
    throw new AppError(
      supabaseFailureDetail(
        'Password was updated but we could not start a new session. Please sign in with your new password.',
        newSessionErr?.message,
      ),
      503,
      'SESSION_REISSUE_FAILED_503',
    )
  }

  const newAccessToken = newSessionWrap.session.access_token
  const newRefreshToken = newSessionWrap.session.refresh_token ?? ''

  await blacklistAccessToken(currentAccessToken)

  const crt = meta?.currentRefreshToken?.trim()
  if (newRefreshToken) {
    if (crt) {
      await finalizeRefreshRotation(crt, newRefreshToken, userId)
    } else {
      await registerRefreshTokenFingerprint(newRefreshToken, userId)
    }
  }

  const support =
    env.SUPPORT_EMAIL?.trim() || env.FROM_EMAIL?.trim() || 'support@example.com'
  const locationHint = env.SECURITY_EMAIL_LOCATION_HINT?.trim() ?? ''
  const base = resolvePublicWebBaseForEmailLinks({ requestOrigin: meta?.requestOrigin })

  let resetUrl = `${base}/forgot-password`
  try {
    const raw = generatePasswordResetRawToken()
    await storePasswordResetToken(raw, userId)
    resetUrl = `${base}/reset-password?token=${raw}`
  } catch {
    logger.warn({ userId }, 'Could not generate reset token for security email — falling back to /forgot-password')
  }

  const emailResult = await sendPasswordChangeSecurityEmail({
    to: authUser.email,
    recipientName: dbUserRow?.name ?? null,
    wasExistingPassword: accountHasPassword,
    when: now,
    deviceLabel: describeUserAgent(meta?.userAgent),
    locationHint,
    resetUrl,
    supportEmail: support,
    teamName: env.EMAIL_SECURITY_TEAM_NAME,
  })

  return {
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
    othersSignedOut,
    securityEmailSent: emailResult.sent,
    ...(emailResult.sent ? {} : { securityEmailFailureReason: emailResult.failureReason }),
  }
}
