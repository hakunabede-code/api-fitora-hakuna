import * as followsService from './follows.service.js'

const CONNECTIONS_LIST_LIMIT = 30

export type ConnectionsShellPayload = {
  followers: Awaited<ReturnType<typeof followsService.listFollowers>>['items']
  following: Awaited<ReturnType<typeof followsService.listFollowing>>['items']
  counts: Awaited<ReturnType<typeof followsService.getFollowCounts>>
}

/** One round-trip for `/connections` — first page of each list plus counts. */
export async function getConnectionsShell(userId: string): Promise<ConnectionsShellPayload> {
  const [followersResult, followingResult, counts] = await Promise.all([
    followsService.listFollowers(userId, { page: 1, limit: CONNECTIONS_LIST_LIMIT }),
    followsService.listFollowing(userId, { page: 1, limit: CONNECTIONS_LIST_LIMIT }),
    followsService.getFollowCounts(userId),
  ])

  return {
    followers: followersResult.items,
    following: followingResult.items,
    counts,
  }
}
