import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/challenges.controller.js'
import { challengeIdParamsSchema } from '../validations/challenges.validation.js'

/** Members' view of community challenges: the same data as `/public/challenges`, plus their own part. */
const challenges = new Hono<AppEnv>()

challenges.use('*', authenticate, requireVerifiedEmail)

challenges.get('/', ctrl.listChallenges)
challenges.get('/:id', validateZod(challengeIdParamsSchema, 'params'), ctrl.getChallenge)
challenges.post('/:id/join', validateZod(challengeIdParamsSchema, 'params'), ctrl.joinChallenge)
challenges.delete('/:id/join', validateZod(challengeIdParamsSchema, 'params'), ctrl.leaveChallenge)

export default challenges
