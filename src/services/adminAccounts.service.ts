import type { UserType } from '@prisma/client'
import { AppError } from '../errors/AppError.js'
import logger from '../config/logger.js'
import { supabaseAdmin } from '../config/supabase.js'
import { userRepository } from '../repositories/user.repository.js'
import { forgotPassword } from './auth/passwordReset.service.js'

/** Sign-in facts that live in Supabase Auth, not in our `users` table. */
export type AccountDetails = {
  email: string | null
  emailVerifiedAt: string | null
  lastSignInAt: string | null
  signInMethods: string[]
  mfaEnabled: boolean
}

const NO_DETAILS: AccountDetails = { email: null, emailVerifiedAt: null, lastSignInAt: null, signInMethods: [], mfaEnabled: false }

async function accountDetailsFor(userId: string): Promise<AccountDetails> {
  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId)
    if (error || !data.user) return NO_DETAILS
    const { user } = data
    return {
      email: user.email ?? null,
      emailVerifiedAt: user.email_confirmed_at ?? null,
      lastSignInAt: user.last_sign_in_at ?? null,
      signInMethods: (user.identities ?? []).map((i) => i.provider),
      mfaEnabled: (user.factors ?? []).some((f) => f.status === 'verified'),
    }
  } catch (err) {
    // One failed lookup should leave a blank cell, not take the Users page down.
    logger.warn({ err, userId }, 'admin account details lookup failed')
    return NO_DETAILS
  }
}

/**
 * Adds email and sign-in details to a page of users. **Super admins only**: the
 * controller decides, so a plain admin's response never carries these fields.
 */
export async function withAccountDetails<T extends { userId: string }>(users: T[]): Promise<(T & AccountDetails)[]> {
  return Promise.all(users.map(async (user) => ({ ...user, ...(await accountDetailsFor(user.userId)) })))
}

/**
 * Emails the normal "reset your password" link. Staff never see or choose the
 * password, or the address: a team member can help a locked-out member without
 * being shown their email. No request origin is passed on, so the link goes to
 * the member app and not to the admin site this was clicked from.
 *
 * Reaching a staff account this way is for the super admin only.
 */
export async function sendPasswordReset(actorType: UserType, targetUserId: string) {
  const target = await userRepository.findUnique({
    where: { userId: targetUserId },
    select: { userId: true, username: true, type: true, deletedAt: true },
  })
  if (!target || target.deletedAt) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND_404')
  }
  if (actorType !== 'SUPER_ADMIN' && (target.type === 'ADMIN' || target.type === 'SUPER_ADMIN')) {
    throw new AppError('Only a super admin can change staff accounts', 403, 'FORBIDDEN_403')
  }
  const { email } = await accountDetailsFor(targetUserId)
  if (!email) {
    throw new AppError('This account has no email address', 409, 'ACCOUNT_HAS_NO_EMAIL_409')
  }
  await forgotPassword(email)
  return { userId: target.userId, username: target.username }
}
