import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import * as headLecturersController from '../controllers/headLecturers.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { paginationSchema } from '../validations/shared/paginationSchema.js'
import { headLecturerParamsSchema, createHeadLecturerSchema, updateHeadLecturerSchema } from '../validations/headLecturerValidation.js'

const headLecturers = new Hono<AppEnv>()

headLecturers.use('*', authenticate, requireVerifiedEmail, authorize('HEAD_LECTURER'))

headLecturers.get('/', validateZod(paginationSchema, 'query'), headLecturersController.getAllHeadLecturers)
headLecturers.get('/:headLecturerId', validateZod(headLecturerParamsSchema, 'params'), headLecturersController.getHeadLecturerById)
headLecturers.post('/', validateZod(createHeadLecturerSchema, 'body'), headLecturersController.createHeadLecturer)
headLecturers.patch('/:headLecturerId', validateZod(headLecturerParamsSchema, 'params'), validateZod(updateHeadLecturerSchema, 'body'), headLecturersController.updateHeadLecturer)
headLecturers.delete('/:headLecturerId', validateZod(headLecturerParamsSchema, 'params'), headLecturersController.deleteHeadLecturer)

export default headLecturers
