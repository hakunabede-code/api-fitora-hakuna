function normalizeHandle(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export function buildGeneratedUsername(userId: string): string {
  const compact = userId.replace(/-/g, '').toLowerCase()
  // Keep within the app's 20-char username UX limit.
  return `user_${compact.slice(0, 14)}`
}

export function deriveUsernameFromIdentity(params: {
  name?: string | null
  email?: string | null
}): string {
  const fromName = params.name ? normalizeHandle(params.name) : ''
  if (fromName) return fromName

  const local = params.email?.split('@')[0] ?? ''
  const fromEmail = normalizeHandle(local)
  if (fromEmail) return fromEmail

  return 'athlete'
}
