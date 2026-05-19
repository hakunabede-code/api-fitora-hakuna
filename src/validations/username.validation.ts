import { z } from 'zod'

/** Lowercase letters, digits, underscore (no dots). */
export const USERNAME_PATTERN = /^[a-z0-9_]+$/

export const USERNAME_MIN_LENGTH = 4
export const USERNAME_MAX_LENGTH = 20

export const USERNAME_VALIDATION_MESSAGE =
  'Username can only use lowercase letters, numbers, and underscore'

export const usernameFieldSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(USERNAME_MIN_LENGTH, 'Username must be at least 4 characters')
  .max(USERNAME_MAX_LENGTH, 'Username must be 20 characters or less')
  .regex(USERNAME_PATTERN, USERNAME_VALIDATION_MESSAGE)

/** Resolve existing profile URLs; legacy accounts may still contain dots. */
export const USERNAME_LOOKUP_PATTERN = /^[a-z0-9._]+$/

export const usernameLookupSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(USERNAME_MIN_LENGTH)
  .max(USERNAME_MAX_LENGTH)
  .regex(USERNAME_LOOKUP_PATTERN)

export function normalizeUsernameInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, USERNAME_MAX_LENGTH)
}
