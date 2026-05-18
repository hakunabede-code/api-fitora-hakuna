import * as followsService from './follows.service.js'

const PROFILE_POSTS_LIMIT = 10

export type ProfileShellPayload = {
  profile: Awaited<ReturnType<typeof followsService.getPublicProfileByUsername>>
  posts: Awaited<ReturnType<typeof followsService.listPublicPostsByUsername>>['items']
  postsHasMore: boolean
  followCounts: Awaited<ReturnType<typeof followsService.getFollowCounts>>
  viewerRelationship: {
    following: boolean
    mutualFriend: boolean
  } | null
}

/** One round-trip for `/profile/:username` — header, first posts page, counts, follow state. */
export async function getPublicProfileShell(
  username: string,
  viewerUserId?: string,
): Promise<ProfileShellPayload> {
  const profile = await followsService.getPublicProfileByUsername(username)

  const [postsResult, followCounts, viewerRelationship] = await Promise.all([
    followsService.listPublicPostsByUsername(
      username,
      { page: 1, limit: PROFILE_POSTS_LIMIT },
      viewerUserId,
    ),
    followsService.getFollowCounts(profile.userId),
    viewerUserId && viewerUserId !== profile.userId
      ? Promise.all([
          followsService.isFollowing(viewerUserId, profile.userId),
          followsService.areMutualFriends(viewerUserId, profile.userId),
        ]).then(([following, mutualFriend]) => ({ following, mutualFriend }))
      : Promise.resolve(null),
  ])

  return {
    profile,
    posts: postsResult.items,
    postsHasMore: postsResult.total > PROFILE_POSTS_LIMIT,
    followCounts,
    viewerRelationship,
  }
}
