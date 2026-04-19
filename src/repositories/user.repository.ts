import { db } from './base.repository.js'

/** Prisma `User` table — credentials, OAuth, profile-related DB rows. */
export const userRepository = db.user
