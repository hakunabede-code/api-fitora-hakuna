import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import * as lecturersController from '../controllers/lecturers.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { paginationSchema } from '../validations/shared/paginationSchema.js'
import { lecturerParamsSchema, createLecturerSchema, updateLecturerSchema } from '../validations/lecturerValidation.js'

const lecturers = new Hono<AppEnv>()

lecturers.use('*', authenticate, requireVerifiedEmail, authorize('HEAD_LECTURER'))

lecturers.get('/', validateZod(paginationSchema, 'query'), lecturersController.getAllLecturers)
lecturers.get('/:lecturerId', validateZod(lecturerParamsSchema, 'params'), lecturersController.getLecturerById)
lecturers.post('/', validateZod(createLecturerSchema, 'body'), lecturersController.createLecturer)
lecturers.patch('/:lecturerId', validateZod(lecturerParamsSchema, 'params'), validateZod(updateLecturerSchema, 'body'), lecturersController.updateLecturer)
lecturers.delete('/:lecturerId', validateZod(lecturerParamsSchema, 'params'), lecturersController.deleteLecturer)

export default lecturers
