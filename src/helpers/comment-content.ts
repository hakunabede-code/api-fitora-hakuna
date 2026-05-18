/** Reply-thread marker persisted in comment `content` (stripped for user-facing copy). */
const REPLY_META_RE = /^\[r:([A-Za-z0-9-]+)\]\s*/

export function stripCommentReplyMeta(content: string): string {
  return content.replace(REPLY_META_RE, '').trimStart()
}

export function commentPreviewForNotification(content: string, maxLen = 120): string {
  const preview = stripCommentReplyMeta(content).replace(/\s+/g, ' ').trim()
  if (!preview) return 'New comment on your post.'
  return preview.length > maxLen ? `${preview.slice(0, maxLen - 1)}…` : preview
}
