import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../types/context.js'
import * as authController from '../controllers/auth.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, authorize } from '../middleware/auth.middleware.js'
import { mfaEnroll, mfaStatus, mfaVerify } from '../controllers/staffMfa.controller.js'
import { authRateLimit, credentialsRateLimit, loginHintRateLimit, mfaRateLimit } from '../middleware/rateLimit.middleware.js'
import {
  registerSchema,
  loginSchema,
  oauthSessionSchema,
  refreshSchema,
  loginHintSchema,
  resendVerificationSchema,
  forgotPasswordSchema,
  verifyEmailSchema,
  resetPasswordSchema,
  updateMeSchema,
  changePasswordSchema,
  finalizeGoogleDisconnectEmailSchema,
} from '../validations/authValidation.js'
import { updateProfileSchema } from '../validations/profileValidation.js'
import { timeout } from '../middleware/timeout.middleware.js'

const mfaVerifySchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') })

const auth = new Hono<AppEnv>()

auth.post('/register', credentialsRateLimit, validateZod(registerSchema, 'body'), authController.register)
auth.post('/login', credentialsRateLimit, validateZod(loginSchema, 'body'), timeout(10_000), authController.login)
auth.post('/login-hint', loginHintRateLimit, validateZod(loginHintSchema, 'body'), authController.loginHint)
auth.post('/oauth-session', authRateLimit, validateZod(oauthSessionSchema, 'body'), authController.oauthSession)
auth.post('/refresh', authRateLimit, validateZod(refreshSchema, 'body'), authController.refresh)
auth.post('/logout', authenticate, authController.logout)

auth.post('/resend-verification', credentialsRateLimit, validateZod(resendVerificationSchema, 'body'), authController.resendVerification)
auth.post('/forgot-password', credentialsRateLimit, validateZod(forgotPasswordSchema, 'body'), authController.forgotPassword)
auth.post('/verify-email', credentialsRateLimit, validateZod(verifyEmailSchema, 'body'), authController.verifyEmail)
auth.post('/reset-password', credentialsRateLimit, validateZod(resetPasswordSchema, 'body'), authController.resetPassword)
auth.get('/mfa/status', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), mfaStatus)
auth.post('/mfa/enroll', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), mfaRateLimit, mfaEnroll)
auth.post('/mfa/verify', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), mfaRateLimit, validateZod(mfaVerifySchema, 'body'), mfaVerify)
auth.get('/me', authenticate, authController.getMe)
auth.patch('/me', authenticate, validateZod(updateMeSchema, 'body'), authController.updateMe)
auth.patch('/me/profile', authenticate, validateZod(updateProfileSchema, 'body'), authController.updateProfile)
auth.patch('/me/password', authenticate, validateZod(changePasswordSchema, 'body'), authController.changePassword)
auth.post(
  '/me/google/finalize-email',
  authenticate,
  validateZod(finalizeGoogleDisconnectEmailSchema, 'body'),
  authController.finalizeGoogleDisconnectEmail,
)
auth.delete('/me/google', authenticate, authController.unlinkGoogle)

export default auth
