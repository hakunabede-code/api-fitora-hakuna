import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import * as studentsController from '../controllers/students.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { studentParamsSchema, studentQuerySchema, createStudentSchema, updateStudentSchema } from '../validations/studentValidation.js'
import { timeout } from '../middleware/timeout.middleware.js'
import { idempotency } from '../middleware/idempotency.middleware.js'

const students = new Hono<AppEnv>()

students.use('*', authenticate, requireVerifiedEmail)

students.get('/', authorize('LECTURER', 'HEAD_LECTURER'), validateZod(studentQuerySchema, 'query'), timeout(15_000), studentsController.getAllStudents)
students.get('/:studentId', authorize('LECTURER', 'HEAD_LECTURER'), validateZod(studentParamsSchema, 'params'), timeout(15_000), studentsController.getStudentById)
students.post('/', authorize('HEAD_LECTURER'), validateZod(createStudentSchema, 'body'), idempotency, timeout(10_000), studentsController.createStudent)
students.patch('/:studentId', authorize('HEAD_LECTURER'), validateZod(studentParamsSchema, 'params'), validateZod(updateStudentSchema, 'body'), timeout(10_000), studentsController.updateStudent)
students.delete('/:studentId', authorize('HEAD_LECTURER'), validateZod(studentParamsSchema, 'params'), timeout(10_000), studentsController.deleteStudent)

export default students
