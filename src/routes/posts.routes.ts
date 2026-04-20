import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/posts.controller.js'
import {
  createPostBodySchema,
  postIdParamsSchema,
  listPostsQuerySchema,
  createCommentBodySchema,
} from '../validations/posts.validation.js'

const posts = new Hono<AppEnv>()

posts.use('*', authenticate, requireVerifiedEmail)

posts.get('/', validateZod(listPostsQuerySchema, 'query'), ctrl.listPosts)
posts.post('/', validateZod(createPostBodySchema, 'body'), ctrl.createPost)
posts.get('/:id', validateZod(postIdParamsSchema, 'params'), ctrl.getPost)
posts.delete('/:id', validateZod(postIdParamsSchema, 'params'), ctrl.deletePost)
posts.post(
  '/:id/comments',
  validateZod(postIdParamsSchema, 'params'),
  validateZod(createCommentBodySchema, 'body'),
  ctrl.postComment,
)
posts.post('/:id/like', validateZod(postIdParamsSchema, 'params'), ctrl.postLike)

export default posts
