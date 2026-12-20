import { userRepository } from '../../repositories/user.repository.js'
import { profileRepository } from '../../repositories/profile.repository.js'
import { Prisma } from '@prisma/client'
import { supabase, supabaseAdmin } from '../../config/supabase.js'
import { broadcastRealtime } from '../../helpers/realtimeBroadcast.js'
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
  computeUnlinkGoogleNeedsPasswordConfirm,
  hasEmailPasswordIdentity,
  hasGoogleIdentity,
  hasMinimumIdentitiesForUnlink,
  resolveHasPasswordLogin,
} from './authIdentities.js'
import { tryLinkEmailIdentityWithClientUpdatePassword } from './supabaseEmailIdentityRepair.js'
import { describeUserAgent } from '../../helpers/clientDevice.js'
import { sendPasswordChangeSecurityEmail } from '../../services/email/passwordChange.email.js'
import { resend } from '../../config/resend.js'
import { scheduleBackground } from '../../helpers/scheduleBackground.js'
import type { UserType, Gender, Race, State } from '@prisma/client'
import {
  type AuthUser,
  authTimestampToDate,
  formatUserResponse,
  userInclude,
} from './userPayload.js'
import { REALTIME_EVENTS } from '../../constants/realtime-events.js'
import { db } from '../../repositories/base.repository.js'
import { logBodyWeight } from '../body-weight.service.js'
import { deriveUsernameFromIdentity } from './username.js'
import {
  CACHE_PREFIX,
  cacheDelPattern,
  cacheGet,
  cacheSet,
  stableHash,
} from '../../helpers/cache.js'

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function invalidateProfileMeCache(userId: string): Promise<void> {
  await cacheDelPattern(`${CACHE_PREFIX}profile:me:${userId}*`)
}

function profileMeCacheKey(userId: string, opts?: { accessToken?: string }) {
  if (opts?.accessToken) {
    return `${CACHE_PREFIX}profile:me:${userId}:tok:${stableHash(opts.accessToken)}`
  }
  return `${CACHE_PREFIX}profile:me:${userId}`
}

const loadMeFromSources = async (userId: string, opts?: { accessToken?: string }) => {
  let dbUser = await userRepository.findUnique({
    where: { userId },
    include: userInclude,
  })
  if (!dbUser) throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')

  const { data: { user: authUser } } = await supabaseAdmin.auth.admin.getUserById(userId)
  const googleLinkedInAuth = hasGoogleIdentity(authUser?.identities)
  if (!googleLinkedInAuth && dbUser.profileGoogleLinkedAt) {
    await userRepository.update({
      where: { userId },
      data: { profileGoogleLinkedAt: null },
    })
    const refreshed = await userRepository.findUnique({
      where: { userId },
      include: userInclude,
    })
    if (refreshed) dbUser = refreshed
  }
  const email = authUser?.email ?? ''
  const usernameFromAuth = deriveUsernameFromIdentity({
    name:
      (authUser?.user_metadata?.username as string) ??
      (authUser?.user_metadata?.name as string) ??
      null,
    email,
  })
  let username = dbUser.username
  if (!username) {
    await userRepository.update({
      where: { userId },
      data: { username: usernameFromAuth },
    })
    username = usernameFromAuth
  }
  const fullName = dbUser.name ?? null
  const isEmailVerified = !!authUser?.email_confirmed_at

  const unlinkGoogleNeedsPasswordConfirm = computeUnlinkGoogleNeedsPasswordConfirm({
    identities: authUser?.identities,
    lastPasswordChangeAt: dbUser.lastPasswordChangeAt,
    accessToken: opts?.accessToken,
    appMetadataProviders: authUser?.app_metadata?.providers as string[] | undefined,
  })

  const authUserFormatted: AuthUser = {
    userId: dbUser.userId,
    email,
    username,
    fullName,
    name: fullName,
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
      googleLinkedInAuth,
    emailVerifiedAt: authTimestampToDate(authUser?.email_confirmed_at),
    lastLoginAt: authTimestampToDate(authUser?.last_sign_in_at),
    createdAt: dbUser.createdAt,
    updatedAt: dbUser.updatedAt,
    profile: dbUser.profile,
    documents: dbUser.documents,
    userGoal: dbUser.userGoal,
    trainerProfile: dbUser.trainerProfile,
    ...(unlinkGoogleNeedsPasswordConfirm ? { unlinkGoogleNeedsPasswordConfirm: true } : {}),
  }
  return formatUserResponse(authUserFormatted)
}

export const getMe = async (userId: string, opts?: { accessToken?: string }) => {
  const cacheKey = profileMeCacheKey(userId, opts)
  const hit = await cacheGet<Awaited<ReturnType<typeof loadMeFromSources>>>(cacheKey)
  if (hit != null) return hit
  const data = await loadMeFromSources(userId, opts)
  await cacheSet(cacheKey, data, env.CACHE_PROFILE_TTL_SEC)
  return data
}

export const updateMe = async (
  userId: string,
  data: { username?: string; name?: string | null },
) => {
  const nextData: { username?: string; name?: string | null } = {}
  if (Object.prototype.hasOwnProperty.call(data, 'username') && data.username?.trim()) {
    nextData.username = data.username.trim().toLowerCase()
  }
  if (Object.prototype.hasOwnProperty.call(data, 'name')) {
    nextData.name = data.name ?? null
  }
  if (Object.keys(nextData).length > 0) {
    try {
      await userRepository.update({
        where: { userId },
        data: nextData,
      })
    } catch (err) {
      const code = (err as Prisma.PrismaClientKnownRequestError | null)?.code
      if (code === 'P2002') {
        throw new AppError(
          'Username is already taken',
          409,
          'USERNAME_TAKEN_409',
          [{ field: 'username', message: 'Username is already taken' }],
        )
      }
      throw err
    }
    await invalidateProfileMeCache(userId)
  }
  const fresh = await getMe(userId)
  if (Object.keys(nextData).length > 0) {
    await broadcastRealtime(`user-events:${userId}`, REALTIME_EVENTS.USER_IDENTITY_UPDATED, {
      username: fresh.username ?? null,
      name: fresh.name ?? null,
      profilePictureUrl: fresh.profilePictureUrl ?? null,
    })
  }
  return fresh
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
    bio?: string | null
    bodyWeightKg?: number | string | null
    bodyHeightM?: number | string | null
    weeklyDistanceKmGoal?: number | null
    dailyCalorieGoal?: number | null
    weeklyActivitiesGoal?: number | null
    dailyWaterGlassesGoal?: number | null
  },
) => {
  const bioVal = data.bio === undefined ? undefined : data.bio
  const bodyWeightVal =
    data.bodyWeightKg === undefined
      ? undefined
      : data.bodyWeightKg === null
        ? null
        : data.bodyWeightKg
  const bodyHeightVal =
    data.bodyHeightM === undefined
      ? undefined
      : data.bodyHeightM === null
        ? null
        : data.bodyHeightM

  if (data.phoneNumber) {
    const taken = await profileRepository.findFirst({
      where: {
        phoneNumber: data.phoneNumber,
        userId: { not: userId },
      },
      select: { userId: true },
    })
    if (taken) {
      throw new AppError(
        'Phone number is already registered',
        409,
        'PHONE_TAKEN_409',
        [{ field: 'phoneNumber', message: 'Phone number is already registered' }],
      )
    }
  }

  try {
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
      bio: bioVal ?? null,
      bodyWeightKg: bodyWeightVal,
      bodyHeightM: bodyHeightVal,
    },
    update: {
      ...(data.phoneNumber !== undefined ? { phoneNumber: data.phoneNumber } : {}),
      ...(data.gender !== undefined ? { gender: data.gender } : {}),
      ...(data.race !== undefined ? { race: data.race } : {}),
      ...(data.dateOfBirth !== undefined
        ? {
            dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : data.dateOfBirth,
          }
        : {}),
      ...(data.streetOne !== undefined ? { streetOne: data.streetOne } : {}),
      ...(data.streetTwo !== undefined ? { streetTwo: data.streetTwo } : {}),
      ...(data.postcode !== undefined ? { postcode: data.postcode } : {}),
      ...(data.city !== undefined ? { city: data.city } : {}),
      ...(data.state !== undefined ? { state: data.state } : {}),
      ...(bioVal !== undefined ? { bio: bioVal } : {}),
      ...(bodyWeightVal !== undefined ? { bodyWeightKg: bodyWeightVal } : {}),
      ...(bodyHeightVal !== undefined ? { bodyHeightM: bodyHeightVal } : {}),
    },
  })
  } catch (err) {
    const code = (err as Prisma.PrismaClientKnownRequestError | null)?.code
    if (code === 'P2002') {
      throw new AppError(
        'Phone number is already registered',
        409,
        'PHONE_TAKEN_409',
        [{ field: 'phoneNumber', message: 'Phone number is already registered' }],
      )
    }
    throw err
  }

  // Each saved weight also lands in the history the Progress chart draws.
  if (typeof bodyWeightVal === 'number' || typeof bodyWeightVal === 'string') {
    await logBodyWeight(userId, Number(bodyWeightVal))
  }

  if (
    data.weeklyDistanceKmGoal !== undefined ||
    data.dailyCalorieGoal !== undefined ||
    data.weeklyActivitiesGoal !== undefined ||
    data.dailyWaterGlassesGoal !== undefined
  ) {
    await db.userGoal.upsert({
      where: { userId },
      create: {
        userId,
        weeklyDistanceKm: data.weeklyDistanceKmGoal ?? null,
        dailyCalorieGoal: data.dailyCalorieGoal ?? null,
        weeklyActivitiesGoal: data.weeklyActivitiesGoal ?? null,
        dailyWaterGlassesGoal: data.dailyWaterGlassesGoal ?? null,
      },
      update: {
        ...(data.weeklyDistanceKmGoal !== undefined
          ? { weeklyDistanceKm: data.weeklyDistanceKmGoal }
          : {}),
        ...(data.dailyCalorieGoal !== undefined ? { dailyCalorieGoal: data.dailyCalorieGoal } : {}),
        ...(data.weeklyActivitiesGoal !== undefined
          ? { weeklyActivitiesGoal: data.weeklyActivitiesGoal }
          : {}),
        ...(data.dailyWaterGlassesGoal !== undefined
          ? { dailyWaterGlassesGoal: data.dailyWaterGlassesGoal }
          : {}),
      },
    })
  }

  await invalidateProfileMeCache(userId)
  const fresh = await loadMeFromSources(userId)
  await cacheSet(profileMeCacheKey(userId), fresh, env.CACHE_PROFILE_TTL_SEC)
  return fresh
}

export type ChangePasswordCompleted = {
  accessToken: string
  refreshToken: string
  othersSignedOut: boolean
  securityEmailSent: boolean
  securityEmailFailureReason?: string
}

export type ChangePasswordResult = { status: 'completed' } & ChangePasswordCompleted

type AdminAuthUser = NonNullable<Awaited<ReturnType<typeof supabaseAdmin.auth.admin.getUserById>>['data']['user']>

async function applyPasswordUpdateWithNewSession(params: {
  userId: string
  authUser: AdminAuthUser
  dbUserRow: { lastPasswordChangeAt: Date | null; name: string | null } | null
  newPassword: string
  accountHadPassword: boolean
  /** JWT used for sign-out(others) and blacklist — the caller's session at change time */
  sessionAccessTokenToRevoke: string
  /** Redis-tracked refresh from the same session, if any */
  currentRefreshToken: string | null
  meta?: {
    userAgent?: string
    clientIp?: string
    requestOrigin?: string
  }
}): Promise<ChangePasswordCompleted> {
  const {
    userId,
    authUser,
    dbUserRow,
    newPassword,
    accountHadPassword,
    sessionAccessTokenToRevoke,
    currentRefreshToken,
    meta,
  } = params

  let othersSignedOut = false
  const { error: signOutOthersErr } = await supabaseAdmin.auth.admin.signOut(sessionAccessTokenToRevoke, 'others')
  if (signOutOthersErr) {
    logger.warn(
      { userId, err: signOutOthersErr.message },
      'signOut(scope=others) before password change failed — other sessions may stay active',
    )
  } else {
    othersSignedOut = true
  }

  const confirmEmailViaPasswordFlow = !authUser.email_confirmed_at
  if (confirmEmailViaPasswordFlow) {
    logger.info(
      { userId, accountHadPassword },
      'Marking email confirmed in Supabase alongside password update',
    )
  }
  const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    password: newPassword,
    ...(confirmEmailViaPasswordFlow ? { email_confirm: true } : {}),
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
    email: authUser.email!,
    password: newPassword,
  })
  if (
    newSessionErr ||
    !newSessionWrap.session?.access_token ||
    !newSessionWrap.session?.refresh_token
  ) {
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
  const newRefreshToken = newSessionWrap.session.refresh_token

  const repaired = await tryLinkEmailIdentityWithClientUpdatePassword({
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
    password: newPassword,
    userId,
  })
  if (!repaired) {
    logger.warn({ userId }, 'Email-identity repair after password change failed')
  }

  const { data: afterSignInUser } = await supabaseAdmin.auth.admin.getUserById(userId)
  logger.info(
    {
      userId,
      identitiesAfterRepair: (afterSignInUser?.user?.identities ?? []).map((i) => {
        const row = i as { provider?: string; id?: string; identity_id?: string }
        return {
          provider: row.provider,
          id: typeof row.id === 'string' ? row.id : undefined,
          identity_id: typeof row.identity_id === 'string' ? row.identity_id : undefined,
        }
      }),
      hasEmailIdentity: hasEmailPasswordIdentity(afterSignInUser?.user?.identities),
    },
    'Identities after signInWithPassword + client updateUser(password) repair',
  )

  await blacklistAccessToken(sessionAccessTokenToRevoke)

  const crt = currentRefreshToken?.trim()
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
    const rawReset = generatePasswordResetRawToken()
    await storePasswordResetToken(rawReset, userId)
    resetUrl = `${base}/reset-password?token=${rawReset}`
  } catch {
    logger.warn({ userId }, 'Could not generate reset token for security email — falling back to /forgot-password')
  }

  const from = env.FROM_EMAIL?.trim()
  const willSendSecurityEmail = Boolean(resend && from)
  if (willSendSecurityEmail) {
    scheduleBackground('password-change-security-email', async () => {
      await sendPasswordChangeSecurityEmail({
        to: authUser.email!,
        recipientName: dbUserRow?.name ?? null,
        wasExistingPassword: accountHadPassword,
        when: now,
        deviceLabel: describeUserAgent(meta?.userAgent),
        locationHint,
        resetUrl,
        supportEmail: support,
        teamName: env.EMAIL_SECURITY_TEAM_NAME,
      })
    })
  }

  return {
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
    othersSignedOut,
    securityEmailSent: willSendSecurityEmail,
  }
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

  if (!accountHasPassword) {
    const completed = await applyPasswordUpdateWithNewSession({
      userId,
      authUser,
      dbUserRow,
      newPassword: newPassword.trim(),
      accountHadPassword: false,
      sessionAccessTokenToRevoke: currentAccessToken,
      currentRefreshToken: meta?.currentRefreshToken?.trim() ?? null,
      meta,
    })
    return { status: 'completed', ...completed }
  }

  const cp = (currentPassword ?? '').trim()

  if (!cp) {
    throw new AppError('Current password is required', 400, 'CURRENT_PASSWORD_REQUIRED_400')
  }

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

  const completed = await applyPasswordUpdateWithNewSession({
    userId,
    authUser,
    dbUserRow,
    newPassword: newPassword.trim(),
    accountHadPassword: accountHasPassword,
    sessionAccessTokenToRevoke: currentAccessToken,
    currentRefreshToken: meta?.currentRefreshToken?.trim() ?? null,
    meta,
  })
  return { status: 'completed', ...completed }
}

/**
 * One-time linking step for Google-first accounts: verifies password via sign-in and runs authenticated
 * `updateUser({ password })` so a second provider row exists upstream (disconnect Google needs ≥2 identities).
 */
export async function finalizeEmailIdentityForGoogleDisconnect(
  userId: string,
  plainPassword: string,
): Promise<Awaited<ReturnType<typeof getMe>>> {
  const pwd = plainPassword.trim()
  if (!pwd) {
    throw new AppError('Password is required', 400, 'CURRENT_PASSWORD_REQUIRED_400')
  }

  const dbUser = await userRepository.findUnique({
    where: { userId },
    include: userInclude,
  })
  if (!dbUser) throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')

  const { data: authWrap, error: authErr } = await supabaseAdmin.auth.admin.getUserById(userId)
  if (authErr || !authWrap?.user) {
    throw new AppError(
      supabaseFailureDetail('Could not load auth user', authErr?.message),
      502,
      'AUTH_LOOKUP_FAILED_502',
    )
  }
  const authUser = authWrap.user

  const hasPw = resolveHasPasswordLogin({
    identities: authUser.identities,
    lastPasswordChangeAt: dbUser.lastPasswordChangeAt,
    accessToken: null,
    appMetadataProviders: authUser.app_metadata?.providers as string[] | undefined,
  })
  if (!hasPw) {
    throw new AppError(
      'Add a password before disconnecting Google.',
      400,
      'GOOGLE_UNLINK_NEEDS_PASSWORD_400',
    )
  }

  if (hasMinimumIdentitiesForUnlink(authUser.identities)) {
    return getMe(userId)
  }

  const emailNorm = authUser.email?.trim()
  if (!emailNorm) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }

  const { data: sessWrap, error: signErr } = await supabase.auth.signInWithPassword({
    email: emailNorm,
    password: pwd,
  })
  if (signErr || !sessWrap.session?.access_token || !sessWrap.session?.refresh_token) {
    logger.warn(
      { userId, err: signErr?.message },
      'finalizeEmailIdentityForGoogleDisconnect: password sign-in failed',
    )
    throw new AppError('Incorrect password.', 401, 'INVALID_CREDENTIALS_401')
  }

  const accessToken = sessWrap.session.access_token
  const refreshToken = sessWrap.session.refresh_token
  await registerRefreshTokenFingerprint(refreshToken, userId)

  const repaired = await tryLinkEmailIdentityWithClientUpdatePassword({
    accessToken,
    refreshToken,
    password: pwd,
    userId,
  })

  logger.info(
    {
      userId,
      repaired,
      identityProvidersRightAfterSignIn: (sessWrap.user.identities ?? []).map((i) => i.provider),
    },
    'finalizeEmailIdentityForGoogleDisconnect: after repair, polling admin identities',
  )

  let lastIdentities = sessWrap.user.identities
  let lastMetaProviders: unknown = sessWrap.user.app_metadata?.providers

  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt > 0) await sleepMs(200)
    const { data: afterWrap } = await supabaseAdmin.auth.admin.getUserById(userId)
    lastIdentities = afterWrap?.user?.identities
    lastMetaProviders = afterWrap?.user?.app_metadata?.providers
    if (hasMinimumIdentitiesForUnlink(lastIdentities)) {
      return getMe(userId)
    }
  }

  logger.warn(
    {
      userId,
      repaired,
      identityProviders: (lastIdentities ?? []).map((i) => i.provider),
      identityCount: lastIdentities?.length ?? 0,
      appMetadataProviders: lastMetaProviders,
    },
    'finalizeEmailIdentityForGoogleDisconnect: identities still insufficient after admin polling',
  )
  throw new AppError(
    'We could not finish linking email sign-in. Try changing your password on Security or contact support.',
    503,
    'GOOGLE_FINALIZE_EMAIL_FAILED_503',
  )
}

/**
 * Identity row UUID for GoTrue `DELETE /user/identities/{identity_id}`.
 * Serialized shape differs by client/version — prefer `identity_id`, then `id`.
 */
function resolveProviderIdentityRecordId(identity: unknown): string | null {
  if (!identity || typeof identity !== 'object') return null
  const o = identity as Record<string, unknown>
  const candidates = ['identity_id', 'id']
  for (const key of candidates) {
    const v = o[key]
    if (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v.trim())) return v.trim()
  }
  return null
}

/**
 * Removes Google OAuth identity via GoTrue **`DELETE /user/identities/{id}`** (user JWT).
 * There is **no** `DELETE /admin/users/.../identities/...` in current GoTrue — that returns 404.
 */
export async function unlinkGoogleIdentity(
  userId: string,
  opts?: { accessToken?: string },
): Promise<Awaited<ReturnType<typeof getMe>>> {
  const accessToken = opts?.accessToken?.trim()
  if (!accessToken) {
    throw new AppError(
      'Sign in again, then try disconnecting Google.',
      401,
      'GOOGLE_UNLINK_NEEDS_ACCESS_TOKEN_401',
    )
  }

  const dbUser = await userRepository.findUnique({
    where: { userId },
    include: userInclude,
  })
  if (!dbUser) throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')

  const { data: authWrap, error: authErr } = await supabaseAdmin.auth.admin.getUserById(userId)
  if (authErr || !authWrap?.user) {
    throw new AppError(
      supabaseFailureDetail('Could not load auth user', authErr?.message),
      502,
      'AUTH_LOOKUP_FAILED_502',
    )
  }
  const authUser = authWrap.user

  const hasPw = resolveHasPasswordLogin({
    identities: authUser.identities,
    lastPasswordChangeAt: dbUser.lastPasswordChangeAt,
    accessToken: opts?.accessToken,
    appMetadataProviders: authUser.app_metadata?.providers as string[] | undefined,
  })

  if (!hasPw) {
    throw new AppError(
      'Add a password before disconnecting Google.',
      400,
      'GOOGLE_UNLINK_NEEDS_PASSWORD_400',
    )
  }
  if (!hasMinimumIdentitiesForUnlink(authUser.identities)) {
    throw new AppError(
      'We can\u2019t disconnect Google yet \u2014 your account still only has Google sign-in on file. Log in once with your email and password, or open Security and save your password again, then try disconnecting.',
      400,
      'GOOGLE_UNLINK_NEEDS_EMAIL_IDENTITY_400',
    )
  }

  const google = authUser.identities?.find((i) => i.provider === 'google')
  if (!google) {
    throw new AppError('Google is not connected.', 400, 'GOOGLE_NOT_LINKED_400')
  }

  const identityId = resolveProviderIdentityRecordId(google)
  if (!identityId) {
    logger.warn(
      { userId, identityKeys: google && typeof google === 'object' ? Object.keys(google as object) : [] },
      'Google identity object missing UUID id (identity_id / id)',
    )
    throw new AppError('Could not disconnect Google. Please try again.', 502, 'IDENTITY_ID_MISSING_502')
  }

  const base = env.SUPABASE_URL.replace(/\/+$/, '')
  /** User-authenticated endpoint (not Admin). Requires `Manual linking` enabled in Auth settings or GoTrue returns 404. */
  const url = `${base}/auth/v1/user/identities/${encodeURIComponent(identityId)}`
  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      /** Same as browser SDK — project key + end-user JWT (not service role bearer). */
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${accessToken}`,
    },
  })

  if (!res.ok) {
    const body = await res.text()
    const lower = body.toLowerCase()
    logger.warn(
      {
        userId,
        identityId,
        path: '/auth/v1/user/identities/:id',
        status: res.status,
        body: body.slice(0, 500),
      },
      'Supabase delete user identity failed',
    )
    if (lower.includes('manual linking is disabled')) {
      throw new AppError(
        'Disconnecting Google isn\u2019t available right now. Please try again later or contact support.',
        503,
        'GOOGLE_UNLINK_MANUAL_LINKING_DISABLED_503',
      )
    }
    if (lower.includes('single_identity_not_deletable')) {
      throw new AppError(
        'Google is still your only sign-in method. Log in with email and password once, or save your password again on Security, wait a moment, then try disconnecting again.',
        422,
        'GOOGLE_UNLINK_SINGLE_IDENTITY_422',
      )
    }
    throw new AppError(
      supabaseFailureDetail('Could not disconnect Google', body || undefined),
      res.status === 422 ? 422 : res.status >= 400 && res.status < 500 ? res.status : 502,
      'GOOGLE_UNLINK_FAILED',
    )
  }

  if (dbUser.profileGoogleLinkedAt) {
    await userRepository.update({
      where: { userId },
      data: { profileGoogleLinkedAt: null },
    })
  }

  await invalidateProfileMeCache(userId)
  return getMe(userId, opts)
}
