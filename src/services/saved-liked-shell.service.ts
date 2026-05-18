import * as postsService from './posts.service.js'

const SAVED_LIKED_LIMIT = 10

export type SavedLikedShellPayload = {
  saved: Awaited<ReturnType<typeof postsService.listSavedPosts>>
  liked: Awaited<ReturnType<typeof postsService.listLikedPosts>>
}

/** One round-trip for `/feed/saved` and `/feed/liked` first pages. */
export async function getSavedLikedShell(viewerUserId: string): Promise<SavedLikedShellPayload> {
  const query = { page: 1, limit: SAVED_LIKED_LIMIT }
  const [saved, liked] = await Promise.all([
    postsService.listSavedPosts(query, viewerUserId),
    postsService.listLikedPosts(query, viewerUserId),
  ])
  return { saved, liked }
}
