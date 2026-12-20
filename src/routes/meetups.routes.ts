import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import { authenticate, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import * as ctrl from '../controllers/meetups.controller.js'
import { createMeetupBodySchema, meetupIdParamsSchema } from '../validations/meetups.validation.js'

/** "Jom Bersukan": members only, because a session says where and when people will be. */
const meetups = new Hono<AppEnv>()

meetups.use('*', authenticate, requireVerifiedEmail)

meetups.get('/', ctrl.listMeetups)
meetups.post('/', validateZod(createMeetupBodySchema, 'body'), ctrl.createMeetup)
meetups.get('/:id', validateZod(meetupIdParamsSchema, 'params'), ctrl.getMeetup)
meetups.delete('/:id', validateZod(meetupIdParamsSchema, 'params'), ctrl.cancelMeetup)
meetups.post('/:id/join', validateZod(meetupIdParamsSchema, 'params'), ctrl.joinMeetup)
meetups.delete('/:id/join', validateZod(meetupIdParamsSchema, 'params'), ctrl.leaveMeetup)

export default meetups
