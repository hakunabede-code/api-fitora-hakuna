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

export const userInclude = {
  profile: true,
  documents: profilePictureDocs,
  userGoal: true,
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
  profile: unknown
  documents: unknown
  userGoal?: unknown
}

/** Map Supabase Auth ISO timestamps to `Date` for API responses. */
export function authTimestampToDate(value: unknown): Date | null {
  if (value == null || value === '') return null
  const d = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(d.getTime()) ? null : d
}

export function formatUserResponse(user: AuthUser) {
  const profile = user.profile as Record<string, unknown> | null
  const docs = user.documents as { fileUrl?: string }[] | null
  const profilePictureUrl = docs?.[0]?.fileUrl ?? null

  let formattedProfile = null
  if (profile) {
    formattedProfile = {
      profileId: profile.profileId,
      bio: profile.bio,
      bodyWeightKg: profile.bodyWeightKg,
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
  } | null
  return {
    userId: user.userId,
    email: user.email,
    username: user.username,
    fullName: user.fullName,
    // Compatibility alias for older clients.
    name: user.fullName,
    type: user.type,
    status: user.status,
    isEmailVerified: user.isEmailVerified,
    hasPasswordLogin: user.hasPasswordLogin,
    hasGoogleLogin: user.hasGoogleLogin,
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
        }
      : null,
  }
}

/** Small session handoff payload for `/auth/refresh` and `/auth/oauth-session` (avoids full profile + goals). */
export function formatSessionBootstrapUser(user: AuthUser) {
  const docs = user.documents as { fileUrl?: string }[] | null
  return {
    userId: user.userId,
    email: user.email,
    username: user.username,
    fullName: user.fullName,
    name: user.name,
    type: user.type,
    status: user.status,
    isEmailVerified: user.isEmailVerified,
    hasPasswordLogin: user.hasPasswordLogin,
    hasGoogleLogin: user.hasGoogleLogin,
    profilePictureUrl: docs?.[0]?.fileUrl ?? null,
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
  throw new AppError(
    'Account already exists. Please log in.',
    409,
    'DUPLICATE_EMAIL_409',
  )
}
