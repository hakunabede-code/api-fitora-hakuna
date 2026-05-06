/** Cursor for keyset pagination on posts ordered by `createdAt` desc, `id` desc. */

export type PostCursorPayload = {
  /** ISO 8601 */
  c: string
  i: string
}

export function encodePostCursor(row: { createdAt: Date; id: string }): string {
  const payload: PostCursorPayload = {
    c: row.createdAt.toISOString(),
    i: row.id,
  }
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

export function decodePostCursor(raw: string | null | undefined): {
  createdAt: Date
  id: string
} | null {
  const s = raw?.trim()
  if (!s) return null
  try {
    const json = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as PostCursorPayload
    const createdAt = new Date(json.c)
    const id = typeof json.i === 'string' ? json.i : ''
    if (!id || Number.isNaN(createdAt.getTime())) return null
    return { createdAt, id }
  } catch {
    return null
  }
}
