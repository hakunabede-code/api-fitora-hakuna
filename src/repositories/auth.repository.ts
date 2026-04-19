/**
 * Auth-related persistence is modeled on the `User` table.
 * Re-export keeps the name aligned with domain language (`auth` vs `user`).
 */
export { userRepository as authRepository } from './user.repository.js'
