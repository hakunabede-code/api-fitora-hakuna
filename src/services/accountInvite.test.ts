import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A new account's invite link has to outlive a reset link: nobody is waiting at
 * their inbox for an invite they did not ask for.
 */

const m = vi.hoisted(() => ({
  storeToken: vi.fn(),
  sendInvite: vi.fn(),
  supabaseReset: vi.fn(),
  resend: { current: {} as object | null },
}))

vi.mock('../redis/passwordResetToken.js', () => ({
  generatePasswordResetRawToken: () => 'raw-token',
  storePasswordResetToken: m.storeToken,
  consumePasswordResetToken: vi.fn(),
}))
vi.mock('../services/email/accountInvite.email.js', () => ({ sendAccountInviteEmail: m.sendInvite }))
vi.mock('../config/resend.js', () => ({
  get resend() {
    return m.resend.current
  },
}))
vi.mock('../config/supabase.js', () => ({
  supabase: { auth: { resetPasswordForEmail: m.supabaseReset } },
  supabaseAdmin: { auth: { admin: {} } },
}))
vi.mock('../config/env.js', async (original) => ({
  env: {
    ...(await original<typeof import('../config/env.js')>()).env,
    FROM_EMAIL: 'noreply@fitora.test',
    PASSWORD_RESET_TTL_SEC: 600,
    ACCOUNT_INVITE_TTL_SEC: 86400,
    EMAIL_SECURITY_TEAM_NAME: 'Fitora',
  },
}))

const { sendAccountInvite } = await import('./auth/passwordReset.service.js')

beforeEach(() => {
  vi.clearAllMocks()
  m.resend.current = {}
  m.sendInvite.mockResolvedValue(true)
  m.supabaseReset.mockResolvedValue({ error: null })
})

describe('sendAccountInvite', () => {
  it('uses the long invite lifetime, not the short reset one', async () => {
    await sendAccountInvite('new@fitora.test', 'u1', null)
    expect(m.storeToken).toHaveBeenCalledWith('raw-token', 'u1', 86400)
  })

  it('links to the normal choose-a-password page with its own token', async () => {
    await sendAccountInvite('new@fitora.test', 'u1', 'Nur')
    const sent = m.sendInvite.mock.calls[0]![0]
    expect(sent.inviteUrl).toMatch(/\/reset-password\?token=raw-token$/)
    expect(sent).toMatchObject({ to: 'new@fitora.test', recipientName: 'Nur' })
  })

  it('waits for the send, so the admin is told the truth if it fails', async () => {
    m.sendInvite.mockResolvedValue(false)
    m.supabaseReset.mockResolvedValue({ error: { message: 'smtp down', status: 500 } })
    await expect(sendAccountInvite('new@fitora.test', 'u1', null)).rejects.toBeTruthy()
  })

  it('falls back to Supabase email when Resend is not set up', async () => {
    m.resend.current = null
    await sendAccountInvite('new@fitora.test', 'u1', null)
    expect(m.supabaseReset).toHaveBeenCalled()
    expect(m.sendInvite).not.toHaveBeenCalled()
  })
})
