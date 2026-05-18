import * as followsService from './follows.service.js'
import * as messagesService from './messages.service.js'

const CHAT_INBOX_ROOMS_LIMIT = 30
const SUGGESTIONS_LIMIT = 5
const FOLLOWING_SEED_LIMIT = 50
const FOLLOWING_SEED_MAX_PAGES = 2

export type ChatInboxShellPayload = {
  rooms: Awaited<ReturnType<typeof messagesService.listMyRooms>>
  suggestions: Awaited<ReturnType<typeof followsService.getSuggestions>>['data']
  followingSeed: Awaited<ReturnType<typeof followsService.listFollowing>>['items']
  unreadCount: number
  /** Mutual-friend flag per suggestion peer — avoids N separate GETs on chat open. */
  suggestionMutual: Record<string, boolean>
}

async function loadFollowingSeed(userId: string) {
  const out: Awaited<ReturnType<typeof followsService.listFollowing>>['items'] = []
  for (let page = 1; page <= FOLLOWING_SEED_MAX_PAGES; page += 1) {
    const { items, total } = await followsService.listFollowing(userId, {
      page,
      limit: FOLLOWING_SEED_LIMIT,
    })
    out.push(...items)
    if (page * FOLLOWING_SEED_LIMIT >= total) break
  }
  return out
}

/** One round-trip for the chat inbox — rooms, suggestions, follow seed, unread badge. */
export async function getChatInboxShell(userId: string): Promise<ChatInboxShellPayload> {
  const [rooms, suggestionsResult, followingSeed, unreadCount] = await Promise.all([
    messagesService.listMyRooms(userId, { limit: CHAT_INBOX_ROOMS_LIMIT }),
    followsService.getSuggestions(userId, SUGGESTIONS_LIMIT),
    loadFollowingSeed(userId),
    messagesService.countInboxUnreadRooms(userId),
  ])

  const suggestionMutual: Record<string, boolean> = {}
  await Promise.all(
    suggestionsResult.data.map(async (peer) => {
      suggestionMutual[peer.userId] = await followsService.areMutualFriends(userId, peer.userId)
    }),
  )

  return {
    rooms,
    suggestions: suggestionsResult.data,
    followingSeed,
    unreadCount,
    suggestionMutual,
  }
}
