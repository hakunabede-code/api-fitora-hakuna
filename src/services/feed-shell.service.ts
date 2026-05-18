import * as followsService from './follows.service.js'
import * as postsService from './posts.service.js'
import * as trainersDirectoryService from './trainersDirectory.service.js'

const FEED_ALL_LIMIT = 10
const SUGGESTIONS_LIMIT = 5
const TRENDING_TRAINERS_LIMIT = 5
const TRENDING_ROUTES_LIMIT = 3

export type FeedShellPayload = {
  feedAll: {
    items: Awaited<ReturnType<typeof postsService.listPosts>>['items']
    hasMore: boolean
    nextCursor: string | null
  }
  feedFollowing: {
    items: Awaited<ReturnType<typeof postsService.listPosts>>['items']
    hasMore: boolean
    nextCursor: string | null
  }
  suggestions: Awaited<ReturnType<typeof followsService.getSuggestions>>['data']
  trendingTrainers: Awaited<ReturnType<typeof trainersDirectoryService.searchTrainers>>['items']
  trendingRoutePosts: Awaited<ReturnType<typeof postsService.listExploreRoutePosts>>['items']
}

/** One round-trip for `/feed` For You + Explore trending defaults. */
export async function getFeedShell(viewerUserId: string): Promise<FeedShellPayload> {
  const [feedAllResult, feedFollowingResult, suggestionsResult, trainersResult, routesResult] =
    await Promise.all([
    postsService.listPosts({ page: 1, limit: FEED_ALL_LIMIT, feed: 'all' }, viewerUserId),
    postsService.listPosts({ page: 1, limit: FEED_ALL_LIMIT, feed: 'following' }, viewerUserId),
    followsService.getSuggestions(viewerUserId, SUGGESTIONS_LIMIT),
    trainersDirectoryService.searchTrainers({
      page: 1,
      limit: TRENDING_TRAINERS_LIMIT,
      sortBy: 'likes',
    }),
    postsService.listExploreRoutePosts(
      { page: 1, limit: TRENDING_ROUTES_LIMIT },
      viewerUserId,
    ),
  ])

  return {
    feedAll: {
      items: feedAllResult.items,
      hasMore: feedAllResult.hasNext,
      nextCursor: feedAllResult.nextCursor,
    },
    feedFollowing: {
      items: feedFollowingResult.items,
      hasMore: feedFollowingResult.hasNext,
      nextCursor: feedFollowingResult.nextCursor,
    },
    suggestions: suggestionsResult.data,
    trendingTrainers: trainersResult.items,
    trendingRoutePosts: routesResult.items,
  }
}
