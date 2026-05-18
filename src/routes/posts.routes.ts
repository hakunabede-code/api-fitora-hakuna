import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/posts.controller.js'
import {
  createPostBodySchema,
  updatePostBodySchema,
  postIdParamsSchema,
  postCommentParamsSchema,
  listPostsQuerySchema,
  listExploreRoutePostsQuerySchema,
  listSavedPostsQuerySchema,
  createCommentBodySchema,
  reportPostBodySchema,
  getPostQuerySchema,
} from '../validations/posts.validation.js'

const posts = new Hono<AppEnv>()

posts.use('*', authenticate, requireVerifiedEmail)

posts.get('/', validateZod(listPostsQuerySchema, 'query'), ctrl.listPosts)
posts.get('/saved', validateZod(listSavedPostsQuerySchema, 'query'), ctrl.listSavedPosts)
posts.get('/liked', validateZod(listSavedPostsQuerySchema, 'query'), ctrl.listLikedPosts)
posts.get(
  '/explore-routes',
  validateZod(listExploreRoutePostsQuerySchema, 'query'),
  ctrl.listExploreRoutePosts,
)
posts.post('/', validateZod(createPostBodySchema, 'body'), ctrl.createPost)
posts.get(
  '/:id',
  validateZod(postIdParamsSchema, 'params'),
  validateZod(getPostQuerySchema, 'query'),
  ctrl.getPost,
)
posts.patch(
  '/:id',
  validateZod(postIdParamsSchema, 'params'),
  validateZod(updatePostBodySchema, 'body'),
  ctrl.updatePost,
)
posts.delete('/:id', validateZod(postIdParamsSchema, 'params'), ctrl.deletePost)
posts.post(
  '/:id/comments',
  validateZod(postIdParamsSchema, 'params'),
  validateZod(createCommentBodySchema, 'body'),
  ctrl.postComment,
)
posts.patch(
  '/:id/comments/:commentId',
  validateZod(postCommentParamsSchema, 'params'),
  validateZod(createCommentBodySchema, 'body'),
  ctrl.updateComment,
)
posts.delete(
  '/:id/comments/:commentId',
  validateZod(postCommentParamsSchema, 'params'),
  ctrl.deleteComment,
)
posts.post('/:id/like', validateZod(postIdParamsSchema, 'params'), ctrl.postLike)
posts.post('/:id/save', validateZod(postIdParamsSchema, 'params'), ctrl.savePost)
posts.delete('/:id/save', validateZod(postIdParamsSchema, 'params'), ctrl.unsavePost)
posts.post('/:id/repost', validateZod(postIdParamsSchema, 'params'), ctrl.savePost)
posts.delete('/:id/repost', validateZod(postIdParamsSchema, 'params'), ctrl.unsavePost)
posts.post(
  '/:id/report',
  validateZod(postIdParamsSchema, 'params'),
  validateZod(reportPostBodySchema, 'body'),
  ctrl.reportPost,
)

export default posts
