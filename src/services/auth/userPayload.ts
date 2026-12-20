import type { UserIdentity } from '@supabase/supabase-js'
import type { UserType } from '@prisma/client'
import { AppError } from '../../errors/AppError.js'
import { findAuthUserByEmail } from './authUserLookup.js'
import { isOAuthOnlyUser } from './authIdentities.js'

/** Latest profile photo for /me — omit `fileSize` (BigInt) for JSON responses. */
export const profilePictureDocs = {
  where: { deletedAt: null, category: 'PROFILE_PICTURE' as const },
  orderBy: { createdAt: 'desc' as const },
  take: 1,
  select: {
    documentId: true,
    userId: true,
    fileName: true,
    originalName: true,
    mimeType: true,
    filePath: true,
    fileUrl: true,
    category: true,
    createdAt: true,
    updatedAt: true,
  },
}

export const trainerProfileMeSelect = {
  id: true,
  status: true,
  paidAt: true,
  tagline: true,
  specializations: true,
  area: true,
  totalClients: true,
  responseRate: true,
  rejectedReason: true,
} as const

export const userInclude = {
  profile: true,
  documents: profilePictureDocs,
  userGoal: true,
  trainerProfile: {
    select: trainerProfileMeSelect,
  },
} as const

export type AuthUser = {
  userId: string
  email: string
  username: string
  fullName: string | null
  name: string | null
  type: UserType
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED'
  isEmailVerified: boolean
  emailVerifiedAt: Date | null
  lastLoginAt: Date | null
  createdAt: Date
  updatedAt: Date
  hasPasswordLogin: boolean
  hasGoogleLogin: boolean
  /** Google linked + password on file, but upstream auth still shows one provider — user should confirm password once. */
  unlinkGoogleNeedsPasswordConfirm?: boolean
  profile: unknown
  documents: unknown
  userGoal?: unknown
  trainerProfile?: unknown
}

/** Minimal user embedded in `/auth/refresh` and `/auth/oauth-session` (no profile/address/goals). */
export type SessionUser = {
  userId: string
  email: string
  username: string
  name: string | null
  type: UserType
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED'
  profilePictureUrl: string | null
  hasPasswordLogin: boolean
  hasGoogleLogin: boolean
  isEmailVerified: boolean
  emailVerifiedAt: Date | null
  lastLoginAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** Map Supabase Auth ISO timestamps to `Date` for API responses. */
export function authTimestampToDate(value: unknown): Date | null {
  if (value == null || value === '') return null
  const d = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(d.getTime()) ? null : d
}

/** JWT access token expiry from Supabase session (`expires_at` is Unix seconds). */
export function supabaseSessionExpiresAtIso(session: { expires_at?: number | undefined }): string | null {
  const sec = session.expires_at
  if (sec == null || !Number.isFinite(sec)) return null
  return new Date(sec * 1000).toISOString()
}

export function formatUserResponse(user: AuthUser) {
  const profile = user.profile as Record<string, unknown> | null
  const docs = user.documents as { fileUrl?: string }[] | null
  const profilePictureUrl = docs?.[0]?.fileUrl ?? null

  let formattedProfile = null
  if (profile) {
    const rawWeight = profile.bodyWeightKg
    const bodyWeightKg =
      rawWeight === null || rawWeight === undefined
        ? null
        : (() => {
            const n = Number(rawWeight)
            return Number.isFinite(n) ? n : null
          })()
    const rawHeight = profile.bodyHeightM
    const bodyHeightM =
      rawHeight === null || rawHeight === undefined
        ? null
        : (() => {
            const n = Number(rawHeight)
            return Number.isFinite(n) ? n : null
          })()
    formattedProfile = {
      profileId: profile.profileId,
      bio: profile.bio,
      bodyWeightKg,
      bodyHeightM,
      phoneNumber: profile.phoneNumber,
      gender: profile.gender,
      race: profile.race,
      dateOfBirth: profile.dateOfBirth,
      state: profile.state,
      address: {
        streetOne: profile.streetOne,
        streetTwo: profile.streetTwo,
        postcode: profile.postcode,
        city: profile.city,
        state: profile.state,
      },
    }
  }
  const ug = user.userGoal as {
    weeklyDistanceKm: number | null
    dailyCalorieGoal: number | null
    weeklyActivitiesGoal: number | null
    dailyWaterGlassesGoal: number | null
  } | null
  const tp = user.trainerProfile as {
    id: string
    status: string
    paidAt: Date | null
    tagline: string | null
    specializations: string[]
    area: string | null
    totalClients: number
    responseRate: number
    rejectedReason: string | null
  } | null
  return {
    userId: user.userId,
    email: user.email,
    username: user.username,
    fullName: user.fullName,
    name: user.fullName,
    type: user.type,
    status: user.status,
    isEmailVerified: user.isEmailVerified,
    hasPasswordLogin: user.hasPasswordLogin,
    hasGoogleLogin: user.hasGoogleLogin,
    ...(user.unlinkGoogleNeedsPasswordConfirm !== undefined
      ? { unlinkGoogleNeedsPasswordConfirm: user.unlinkGoogleNeedsPasswordConfirm }
      : {}),
    emailVerifiedAt: user.emailVerifiedAt,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    profile: formattedProfile,
    profilePictureUrl,
    goals: ug
      ? {
          weeklyDistanceKm: ug.weeklyDistanceKm,
          dailyCalorieGoal: ug.dailyCalorieGoal,
          weeklyActivitiesGoal: ug.weeklyActivitiesGoal,
          dailyWaterGlassesGoal: ug.dailyWaterGlassesGoal,
        }
      : null,
    trainerProfile: tp
      ? {
          id: tp.id,
          status: tp.status,
          paidAt: tp.paidAt,
          tagline: tp.tagline,
          specializations: tp.specializations,
          area: tp.area,
          totalClients: tp.totalClients,
          responseRate: tp.responseRate,
          rejectedReason: tp.rejectedReason,
        }
      : null,
  }
}

export function formatSessionUser(user: AuthUser): SessionUser {
  const docs = user.documents as { fileUrl?: string | null }[] | null
  const displayName = user.fullName ?? user.name ?? null
  return {
    userId: user.userId,
    email: user.email,
    username: user.username,
    name: displayName,
    type: user.type,
    status: user.status,
    profilePictureUrl: docs?.[0]?.fileUrl ?? null,
    hasPasswordLogin: user.hasPasswordLogin,
    hasGoogleLogin: user.hasGoogleLogin,
    // The account status screen reads these; without them it called a verified account unverified.
    isEmailVerified: user.isEmailVerified,
    emailVerifiedAt: user.emailVerifiedAt,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

export function isGoogleIdentityOlderThanEmail(identities: UserIdentity[]): boolean | null {
  const google = identities.find((i) => i.provider === 'google')
  const email = identities.find((i) => i.provider === 'email')
  if (!google?.created_at || !email?.created_at) return null
  return new Date(google.created_at).getTime() < new Date(email.created_at).getTime()
}

export async function throwDuplicateEmailConflict(email: string): Promise<never> {
  const u = await findAuthUserByEmail(email)
  if (u && isOAuthOnlyUser(u)) {
    throw new AppError(
      'Account already exists. Please sign in with Google.',
      409,
      'DUPLICATE_EMAIL_GOOGLE_409',
    )
  }
  throw new AppError('Account already exists. Please log in.', 409, 'DUPLICATE_EMAIL_409')
}
