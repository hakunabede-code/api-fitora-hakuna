import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import * as coursesController from '../controllers/courses.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { paginationSchema } from '../validations/shared/paginationSchema.js'
import { courseParamsSchema, createCourseSchema, updateCourseSchema } from '../validations/courseValidation.js'

const courses = new Hono<AppEnv>()

courses.use('*', authenticate, requireVerifiedEmail)

courses.get('/list', coursesController.getCoursesForSelect)
courses.get('/', authorize('LECTURER', 'HEAD_LECTURER'), validateZod(paginationSchema, 'query'), coursesController.getAllCourses)
courses.get('/:courseId', authorize('LECTURER', 'HEAD_LECTURER'), validateZod(courseParamsSchema, 'params'), coursesController.getCourseById)
courses.post('/', authorize('HEAD_LECTURER'), validateZod(createCourseSchema, 'body'), coursesController.createCourse)
courses.patch('/:courseId', authorize('HEAD_LECTURER'), validateZod(courseParamsSchema, 'params'), validateZod(updateCourseSchema, 'body'), coursesController.updateCourse)
courses.delete('/:courseId', authorize('HEAD_LECTURER'), validateZod(courseParamsSchema, 'params'), coursesController.deleteCourse)

export default courses
