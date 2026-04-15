import { AppError } from './AppError.js'

export type ThrowMappedSupabaseAuthOptions = {
  /** When set, "invalid redirect" style errors include this URL in the message. */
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
    throw new AppError(
      supabaseFailureDetail(
        'Too many emails were requested for this address. Wait and try again, or raise “Minimum interval per user” under Supabase → Authentication → SMTP.',
        raw,
      ),
      429,
      'AUTH_EMAIL_COOLDOWN_429',
    )
  }

  if (
    redirectUrl &&
    (lower.includes('redirect') ||
      lower.includes('redirect_uri') ||
      lower.includes('invalid redirect'))
  ) {
    throw new AppError(
      `Supabase rejected the redirect URL. Add this exact URL under Authentication → URL configuration → Redirect URLs: ${redirectUrl}`,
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
    throw new AppError(
      supabaseFailureDetail(
        'Supabase could not send the email (SMTP / provider). If you use Resend in test mode, only your Resend-account email may work—verify a sending domain or fix Authentication → SMTP in Supabase. For local dev you can turn off “Confirm email” under Authentication → Providers → Email.',
        raw,
      ),
      503,
      'SUPABASE_EMAIL_DELIVERY_503',
    )
  }
  if (lower.includes('signups not allowed') || lower.includes('signup disabled')) {
    throw new AppError('Email sign-ups are disabled in this Supabase project.', 403, 'SIGNUPS_DISABLED_403')
  }
}

export function supabaseFailureDetail(prefix: string, raw?: string): string {
  const r = (raw ?? '').trim()
  return r ? `${prefix}: ${r}` : prefix
}
