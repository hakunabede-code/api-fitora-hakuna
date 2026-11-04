import { resend } from '../../config/resend.js'
import { env } from '../../config/env.js'
import logger from '../../config/logger.js'

type AccountInviteEmailInput = {
  to: string
  recipientName: string | null
  inviteUrl: string
  teamName: string
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Someone was given an account, as opposed to asking for a reset: different words, longer link. */
export async function sendAccountInviteEmail(input: AccountInviteEmailInput): Promise<boolean> {
  const from = env.FROM_EMAIL?.trim()
  if (!resend || !from) {
    logger.debug('Skipping account invite email: RESEND_API_KEY or FROM_EMAIL not set')
    return false
  }

  const firstName = (input.recipientName ?? '').trim().split(/\s+/)[0] || 'there'
  const hours = Math.round(env.ACCOUNT_INVITE_TTL_SEC / 3600)

  const html = `
<!DOCTYPE html>
<html>
<body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111;max-width:560px;margin:0 auto;padding:24px;">
  <p>Hi ${escapeHtml(firstName)},</p>
  <p>An account has been created for you on Fitora. Choose a password to start using it.</p>

  <p>
    <a href="${escapeHtml(input.inviteUrl)}"
       style="display:inline-block;padding:10px 20px;background:#111827;color:#fff;
              text-decoration:none;border-radius:6px;font-weight:500;">
      Choose your password
    </a>
  </p>

  <div style="margin:16px 0;padding:12px 16px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;">
    <p style="margin:0 0 4px 0;font-size:12px;color:#6b7280;">
      Or copy this link and paste it into your browser address bar:
    </p>
    <p style="margin:0;font-size:13px;color:#111;word-break:break-all;font-family:monospace;">
      ${escapeHtml(input.inviteUrl)}
    </p>
  </div>

  <p style="font-size:14px;color:#6b7280;">This link expires in ${hours} hours. If you were not expecting this, you can ignore this email.</p>
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;" />
  <p style="font-size:13px;color:#6b7280;">${escapeHtml(input.teamName)}</p>
</body>
</html>`

  const text = [
    `Hi ${firstName},`,
    '',
    'An account has been created for you on Fitora. Choose a password using this link:',
    input.inviteUrl,
    '',
    `Link expires in ${hours} hours. If you were not expecting this, you can ignore this email.`,
    '',
    input.teamName,
  ].join('\n')

  const { error } = await resend.emails.send({
    from,
    to: [input.to],
    subject: 'Your Fitora account is ready',
    html,
    text,
  })
  if (error) {
    logger.warn({ resendError: error }, 'Resend account invite email failed')
    return false
  }
  return true
}
