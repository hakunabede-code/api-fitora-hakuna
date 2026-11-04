import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { setRefreshCookie } from '../helpers/cookies.js'
import { response } from '../helpers/response.js'
import * as staffMfaService from '../services/auth/staffMfa.service.js'

const bearerToken = (c: Context<AppEnv>) => c.req.header('Authorization')?.slice(7) ?? ''

export const mfaStatus = async (c: Context<AppEnv>): Promise<Response> => {
  const status = await staffMfaService.getMfaStatus(c.get('user')!.userId, bearerToken(c))
  return response(c, 200, '2FA status', status)
}

export const mfaEnroll = async (c: Context<AppEnv>): Promise<Response> => {
  const setup = await staffMfaService.enrollMfa(c.get('user')!.userId, bearerToken(c))
  return response(c, 200, 'Scan the code with your authenticator app', setup)
}

export const mfaVerify = async (c: Context<AppEnv>): Promise<Response> => {
  const { code } = c.get('validatedBody') as { code: string }
  const session = await staffMfaService.verifyMfaCode(c.get('user')!.userId, bearerToken(c), code)
  setRefreshCookie(c, session.refreshToken)
  return response(c, 200, '2FA verified', session)
}
