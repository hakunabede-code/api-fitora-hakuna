import { AppError } from './AppError.js'
import logger from '../config/logger.js'

export type ThrowMappedSupabaseAuthOptions = {
  /** Used for server logs only — never sent to clients. */
  redirectUrl?: string
  /** GoTrue `status` / `code` when available (e.g. forgot-password rate limit). */
  supabaseStatus?: number
  supabaseCode?: string
}

/**
 * Maps common GoTrue / Supabase Auth client errors (sign-up, reset email, resend).
 * Call after handling duplicate-email cases. If nothing matches, returns so the
 * caller can throw a generic failure with {@link supabaseFailureDetail}.
 */
export function throwMappedSupabaseClientAuthError(
  rawMessage: string | undefined,
  options?: ThrowMappedSupabaseAuthOptions,
): void {
  const raw = (rawMessage ?? '').trim()
  if (!raw) return
  const lower = raw.toLowerCase()
  const redirectUrl = options?.redirectUrl?.trim()
  const st = options?.supabaseStatus
  const sc = (options?.supabaseCode ?? '').toLowerCase()

  if (
    st === 429 ||
    sc === 'over_email_send_rate_limit' ||
    lower.includes('only request this after') ||
    lower.includes('over_email_send_rate_limit')
  ) {
    logger.warn(
      { authVendor: 'supabase', kind: 'email_rate_limit', raw, supabaseStatus: st, supabaseCode: sc },
      'Supabase auth email rate limit',
    )
    throw new AppError('Too many email requests. Please wait and try again.', 429, 'AUTH_EMAIL_COOLDOWN_429')
  }

  if (
    redirectUrl &&
    (lower.includes('redirect') ||
      lower.includes('redirect_uri') ||
      lower.includes('invalid redirect'))
  ) {
    logger.warn(
      { authVendor: 'supabase', kind: 'redirect_not_allowed', redirectUrl, raw },
      'Supabase rejected redirect URL',
    )
    throw new AppError(
      'This sign-in or email link could not be completed. Please try again or contact support.',
      400,
      'SUPABASE_REDIRECT_NOT_ALLOWED_400',
    )
  }
  const looksLikeEmailSendFailure =
    lower.includes('smtp') ||
    lower.includes('mailer') ||
    (lower.includes('sending') &&
      (lower.includes('mail') ||
        lower.includes('email') ||
        lower.includes('confirmation') ||
        lower.includes('recovery') ||
        lower.includes('magic'))) ||
    lower.includes('unable to send') ||
    lower.includes('could not send') ||
    lower.includes('failed to send') ||
    lower.includes('error sending') ||
    (lower.includes('confirmation') && lower.includes('send')) ||
    (lower.includes('verification') && lower.includes('send'))

  if (looksLikeEmailSendFailure) {
    logger.warn({ authVendor: 'supabase', kind: 'email_send_failed', raw }, 'Supabase email send failed')
    throw new AppError('Email could not be sent. Please try again later.', 503, 'SUPABASE_EMAIL_DELIVERY_503')
  }
  if (lower.includes('signups not allowed') || lower.includes('signup disabled')) {
    logger.warn({ authVendor: 'supabase', kind: 'signups_disabled', raw }, 'Supabase signups disabled')
    throw new AppError('New sign-ups are not available.', 403, 'SIGNUPS_DISABLED_403')
  }
}

/** User-facing message only. Raw vendor errors are logged, never concatenated into API responses. */
export function supabaseFailureDetail(prefix: string, raw?: string): string {
  const r = (raw ?? '').trim()
  if (r) {
    logger.warn({ authVendor: 'supabase', supabaseRaw: r }, prefix)
  }
  return prefix
}
