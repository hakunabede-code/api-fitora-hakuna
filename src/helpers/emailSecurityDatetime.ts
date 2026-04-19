import { env } from '../config/env.js'

/**
 * Date/time lines for security & reset emails using {@link env.APP_TIMEZONE}
 * (default Asia/Kuala_Lumpur) and {@link env.APP_TIMEZONE_LABEL} in templates.
 */
export function formatEmailSecurityDatetime(d: Date): { dateLine: string; timeLine: string } {
  const timeZone = env.APP_TIMEZONE
  return {
    dateLine: d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone,
    }),
    timeLine: d.toLocaleTimeString('en-GB', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone,
    }),
  }
}
